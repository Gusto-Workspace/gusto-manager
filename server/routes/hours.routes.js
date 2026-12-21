const express = require("express");
const router = express.Router();
const authenticateToken = require("../middleware/authentificate-token");
const { authorizeRestaurantAccess } = require("../middleware/authorize-restaurant-access");

// MODELS
const RestaurantModel = require("../models/restaurant.model");
const {
  sanitizeExceptionalClosures,
} = require("../services/reservations/restaurant-exceptional-closures.service");

const {
  reconcile, previewOrConflict, conflict,
} = require("../services/reservations/reservation-hours-limits.service");

const path = "/restaurants/:id/opening_hours";
const access = authorizeRestaurantAccess({ paramName: "id", requiredOption: "restaurant" });
router.post(path + "/preview", authenticateToken, access, updateHours);
router.put(path, authenticateToken, access, updateHours);

async function updateHours(req, res) {
  const restaurantId = req.params.id;
  const { openingHours, exceptionalClosures } = req.body;

  try {
    if (!Array.isArray(openingHours)) {
      return res.status(400).json({ message: "Invalid openingHours format" });
    }

    // Formater les heures d'ouverture sans limiter à une seule plage
    const formattedOpeningHours = openingHours.map((hour) => {
      return {
        day: hour.day,
        isClosed: hour.isClosed,
        hours: hour.isClosed
          ? []
          : hour.hours.map((h) => ({
              open: h.open,
              close: h.close,
            })),
      };
    });

    const update = { opening_hours: formattedOpeningHours };

    if (exceptionalClosures !== undefined) {
      if (!Array.isArray(exceptionalClosures)) {
        return res
          .status(400)
          .json({ message: "Invalid exceptionalClosures format" });
      }

      if (
        exceptionalClosures.some(
          (date) =>
            !/^\d{4}-\d{2}-\d{2}$/.test(String(date)) ||
            !sanitizeExceptionalClosures([date]).length,
        )
      ) {
        return res
          .status(400)
          .json({ message: "Invalid exceptional closure date" });
      }

      const sanitizedClosures =
        sanitizeExceptionalClosures(exceptionalClosures);
      update.exceptional_closures = sanitizedClosures;
    }

    const current = await RestaurantModel.findById(restaurantId)
      .select("opening_hours reservationsSettings __v");
    if (!current) return res.status(404).json({ message: "Restaurant not found" });
    const plan = reconcile(current, formattedOpeningHours, current.reservationsSettings?.toObject());
    if (previewOrConflict(req, res, current, plan)) return;
    if (plan.removed) update["reservationsSettings.slot_cover_limits"] = plan.limits;

    const restaurant = await RestaurantModel.findOneAndUpdate(
      { _id: restaurantId, __v: current.__v ?? null },
      { $set: update, $inc: { __v: 1 } },
      { new: true, runValidators: true },
    )
      .select("opening_hours exceptional_closures");

    if (!restaurant) {
      return res.status(409).json(conflict);
    }

    res.status(200).json({
      message: "Opening hours updated successfully",
      restaurant,
    });
  } catch (error) {
    console.error("Error updating opening hours:", error);
    res.status(500).json({ message: "Internal server error" });
  }
}

module.exports = router;
