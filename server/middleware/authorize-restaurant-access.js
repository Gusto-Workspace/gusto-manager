const RestaurantModel = require("../models/restaurant.model");
const EmployeeModel = require("../models/employee.model");
const { isObjectIdOrHexString } = require("mongoose");

function getEmployeeProfile(employee, restaurantId) {
  return (employee?.restaurantProfiles || []).find(
    (profile) =>
      String(profile?.restaurant?._id || profile?.restaurant || "") ===
      String(restaurantId || ""),
  );
}

async function userCanAccessRestaurant(
  user,
  restaurant,
  { requiredOption = null, requiredOptionsAny = null, ownerOnly = false } = {},
) {
  if (!user || !restaurant) return false;

  if (user.role === "owner") {
    return (
      String(restaurant.owner_id?._id || restaurant.owner_id || "") ===
      String(user.id || "")
    );
  }

  if (ownerOnly || user.role !== "employee") return false;

  const restaurantId = String(restaurant._id || "");
  const populatedEmployee = (restaurant.employees || []).find(
    (employee) => String(employee?._id || employee || "") === String(user.id),
  );
  if (!populatedEmployee) return false;
  const requiredOptions = Array.isArray(requiredOptionsAny)
    ? requiredOptionsAny.filter(Boolean)
    : requiredOption
      ? [requiredOption]
      : [];
  if (!requiredOptions.length) return true;

  let profile = getEmployeeProfile(populatedEmployee, restaurantId);

  if (!Array.isArray(populatedEmployee.restaurantProfiles)) {
    const employee = await EmployeeModel.findById(user.id)
      .select("restaurantProfiles")
      .lean();
    profile = getEmployeeProfile(employee, restaurantId);
  }

  return requiredOptions.some((option) => profile?.options?.[option] === true);
}

function authorizeRestaurantAccess({
  paramName = "restaurantId",
  requiredOption = null,
  requiredOptionsAny = null,
  ownerOnly = false,
  deny = (res, status, code, message) => res.status(status).json({ message }),
} = {}) {
  return async function authorizeRestaurantAccessMiddleware(req, res, next) {
    try {
      const restaurantId = req.params?.[paramName];
      if (!isObjectIdOrHexString(restaurantId)) {
        return deny(res, 400, "INVALID_RESTAURANT_ID", "Invalid restaurant");
      }
      if (req.user?.role !== "owner" && (ownerOnly || req.user?.role !== "employee")) {
        return deny(res, 403, "ACCESS_DENIED", "Forbidden");
      }
      const restaurant = await RestaurantModel.findById(restaurantId)
        .select("_id owner_id employees options.take_away options.customers options.menus")
        .populate("employees", "restaurantProfiles");

      if (!restaurant) {
        return deny(res, 404, "RESTAURANT_NOT_FOUND", "Restaurant not found");
      }

      const authorized = await userCanAccessRestaurant(req.user, restaurant, {
        requiredOption,
        requiredOptionsAny,
        ownerOnly,
      });
      if (!authorized) {
        return deny(res, 403, "ACCESS_DENIED", "Forbidden");
      }

      req.authorizedRestaurant = restaurant;
      return next();
    } catch (error) {
      console.error("Restaurant authorization error:", error?.message || error);
      return deny(res, 500, "ACCESS_CHECK_FAILED", "Internal server error");
    }
  };
}

module.exports = {
  authorizeRestaurantAccess,
  userCanAccessRestaurant,
};
