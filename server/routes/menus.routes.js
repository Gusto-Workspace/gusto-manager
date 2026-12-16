const express = require("express");
const { Error: MongooseError, isObjectIdOrHexString } = require("mongoose");
const authenticateToken = require("../middleware/authentificate-token");
const { authorizeRestaurantAccess } = require("../middleware/authorize-restaurant-access");
const { serializeMenu } = require("../services/menus/menu-read.service");
const {
  MenuError, listMenus, getMenu, createMenu, duplicateMenu, updateMenu, deleteMenu, reorderMenus,
} = require("../services/menus/menu-write.service");

const router = express.Router();
const privatePath = "/restaurants/:restaurantId/menus";
const deny = (res, status, code, message) => res.status(status).json({ error: { code, message } });

function replyError(res, error) {
  if (error instanceof MenuError) {
    return res.status(error.status).json({ error: { code: error.code, message: error.message } });
  }
  if (error instanceof MongooseError.VersionError || error instanceof MongooseError.DocumentNotFoundError) {
    return res.status(409).json({ error: { code: "REVISION_CONFLICT", message: "Le menu a changé. Rechargez-le avant de réessayer." } });
  }
  if (error instanceof MongooseError.ValidationError || error instanceof MongooseError.CastError ||
      error instanceof MongooseError.StrictModeError) {
    return res.status(422).json({ error: { code: "INVALID_MENU", message: "Données du menu invalides.",
      fields: Object.keys(error.errors ?? {}).map((path) => ({ path })) } });
  }
  console.error("Menus operation failed", error.name, error.code);
  return res.status(503).json({ error: { code: "TRANSACTION_FAILED", message: "L’opération n’a pas pu être confirmée. Réessayez après vérification." } });
}

function action(handler) {
  return async (req, res) => {
    try { await handler(req, res); }
    catch (error) { replyError(res, error); }
  };
}

router.use(privatePath, (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
}, authenticateToken.withDenial((res, code, message) => deny(res, 403, code, message)),
authorizeRestaurantAccess({ requiredOption: "menus", deny }), (req, res, next) => {
  if (req.authorizedRestaurant.options?.menus !== true) {
    return replyError(res, new MenuError(403, "MENU_MODULE_UNAVAILABLE", "Le module Menus est indisponible pour ce restaurant."));
  }
  next();
});

router.get(privatePath, action(async (req, res) => {
  res.json({ ...await listMenus(req.params.restaurantId), amountUnit: "cent" });
}));

function sendCreation(res, { menu, created, orderRevision }) {
  res.status(created ? 201 : 200).json({ menu: serializeMenu(menu, { privateRead: true }), orderRevision });
}

router.post(privatePath, action(async (req, res) => {
  sendCreation(res, await createMenu(req.params.restaurantId, req.get("Idempotency-Key"), req.body));
}));

router.put(`${privatePath}/order`, action(async (req, res) => {
  res.json(await reorderMenus(req.params.restaurantId, req.body?.orderedMenuIds, req.body?.baseOrderRevision));
}));

router.get(`${privatePath}/:menuId`, action(async (req, res) => {
  const { restaurantId, menuId } = req.params;
  const menu = await getMenu(restaurantId, menuId);
  res.json({ menu: serializeMenu(menu, { privateRead: true }), amountUnit: "cent" });
}));

router.put(`${privatePath}/:menuId`, action(async (req, res) => {
  const { restaurantId, menuId } = req.params;
  const menu = await updateMenu(restaurantId, menuId, req.body?.baseRevision, req.body?.menu);
  res.json({ menu: serializeMenu(menu, { privateRead: true }) });
}));

router.patch(`${privatePath}/:menuId/visibility`, action(async (req, res) => {
  const { restaurantId, menuId } = req.params;
  const menu = await updateMenu(restaurantId, menuId, req.body?.baseRevision, req.body?.visible, true);
  res.json({ menu: serializeMenu(menu, { privateRead: true }) });
}));

router.post(`${privatePath}/:menuId/duplicate`, action(async (req, res) => {
  const { restaurantId, menuId } = req.params;
  sendCreation(res, await duplicateMenu(restaurantId, menuId, req.get("Idempotency-Key"),
    req.body?.sourceRevision, req.acceptsLanguages("fr", "en")));
}));

router.delete(`${privatePath}/:menuId`, action(async (req, res) => {
  res.json(await deleteMenu(req.params.restaurantId, req.params.menuId, req.body?.baseRevision));
}));

router.get("/public/restaurants/:restaurantId/menus", action(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { restaurantId } = req.params;
  if (!isObjectIdOrHexString(restaurantId)) throw new MenuError(400, "INVALID_RESTAURANT_ID", "Identifiant de restaurant invalide.");
  const menus = await listMenus(restaurantId, true);
  res.json({ contractVersion: 2, amountUnit: "cent", menus });
}));

module.exports = router;
