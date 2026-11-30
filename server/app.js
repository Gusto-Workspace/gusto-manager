require("dotenv").config();
require("./services/cron-job/backup.service");
require("./services/cron-job/customer-tags.service");
require("./services/cron-job/reservation-reminders.service");
require("./services/cron-job/sms-reminders.service");
require("./services/callsense/cron/callsense-onboarding.service");
require("./services/cron-job/reservation-bank-hold-authorization.service");
require("./services/cron-job/reservation-bank-hold-expiration.service");
require("./services/cron-job/reservation-lifecycle.service");
require("./services/cron-job/gift-card-lifecycle.service");
require("./services/cron-job/gift-card-fulfillment.service");
require("./services/cron-job/take-away-lifecycle.service");
const express = require("express");
const http = require("http");
const cors = require("cors");
const mongoose = require("mongoose");
const { mountSseRoute, mountAdminBillingSseRoute } = require("./services/shared/sse-bus.service");
const stripeBillingWebhook = require("./routes/stripe-billing-webhook.routes");

// APP
const app = express();
const PORT = process.env.PORT || 8012;

// HTTP
const server = http.createServer(app);

// Render/reverse proxy: req.ip doit refléter le client pour le rate limiting.
app.set("trust proxy", 1);

// SMS - WEBHOOK
const smsmodeWebhookRoutes = require("./routes/smsmode-webhook.routes");
app.use("/api", smsmodeWebhookRoutes);

// MONGOOSE
mongoose
  .connect(process.env.CONNECTION_STRING, { connectTimeoutMS: 5000 })
  .then(() => {
    console.log("Connected to MongoDB BDD");
    if (process.env.STRIPE_BILLING_WEBHOOK_SECRET) {
      stripeBillingWebhook.resumeBillingAlerts().catch((error) => console.error("[billing-alert-resume]", error.code || error.name));
    }
    try {
      require("./services/callsense/cron/callsense-metering.service");
    } catch (error) {
      console.error("[callsense-initialization]", error);
    }
  })
  .catch((err) => console.error("MongoDB connection error:", err));

// CORS
app.use(
  cors({
    origin: [
      "https://www.gusto-manager.com", // Client
      "https://www.lacoquille-concarneau.fr", // Client La coquille
      "https://www.embrunslorient.fr", // Client Embruns
      "https://www.bourrasquekerroch.fr", // Client Bourrasque
      "https://gusto-manager.onrender.com", // Server
      "https://reservations-module.vercel.app", // module reservations test
      "https://alassiettebrive.com", // Client A l'Assiette
      "https://www.lescapucinsbylily.fr", // Client Capucins by Lily
      "https://www.brasserielesartistes.fr", // Client Les Artistes
      "https://www.jacasse-montauban.fr", // Client Jacasse
      "https://www.lambassade-montauban.fr", // Client l'Ambassade
      "https://www.lejardindepauline82.fr", // Client Le jardin de Pauline
      "https://www.le-ventadour-montauban.fr", // Client Le Ventadour
      // Tous les sites provisoires Gusto Manager
      /^https:\/\/[a-z0-9-]+\.gusto-manager\.com$/i,
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    credentials: true,
    allowedHeaders: [
      "Origin",
      "X-Requested-With",
      "Content-Type",
      "Accept",
      "Authorization",
      "Cache-Control",
      "Pragma",
      "x-gusto-timestamp",
      "x-gusto-signature",
      "X-Request-Id",
      "X-Correlation-Id",
      "Idempotency-Key",
      "X-Take-Away-Token",
      "X-Smsmode-256",
    ],
    exposedHeaders: ["X-Request-Id"],
  }),
);
app.options("*", cors());

// JSON
app.use("/api", stripeBillingWebhook);
app.post(
  "/api/restaurants/:restaurantId/employees/:employeeId/shifts/batch",
  express.json({ limit: "3mb" }),
);
app.use("/api/public/contract-signatures", express.json({ limit: "750kb" }), (error, _req, res, _next) => {
  const tooLarge = error.type === "entity.too.large";
  res.set("Cache-Control", "no-store").status(tooLarge ? 413 : 400).json({
    message: tooLarge ? "La signature est trop volumineuse. Effacez le tracé et recommencez." : "Les données de signature sont invalides.",
  });
});
app.use(express.json());

// SSE BUS
mountSseRoute(app);
mountAdminBillingSseRoute(app);

// ROUTES
const apiRoutes = "/api";
const authRoutes = require("./routes/auth.routes");
const {
  restrictAccountantAccess,
} = require("./middleware/restrict-accountant-access");

app.use(apiRoutes, authRoutes);
app.use(apiRoutes, restrictAccountantAccess);
app.use(apiRoutes, require("./routes/commercial-accounts.routes"));
app.use(apiRoutes, require("./routes/commercial-prospects.routes"));
app.use(apiRoutes, require("./routes/commercial-documents.routes"));
app.use(apiRoutes, require("./routes/commercial-pilotage.routes"));
app.use(apiRoutes, require("./routes/commercial-resources.routes"));

// ADMIN
const dashboardAdminRoutes = require("./routes/admin/dashboard.routes");
const restaurantsAdminRoutes = require("./routes/admin/restaurants.routes");
const skelloImportRoutes = require("./routes/admin/skello-import.routes");
const hrConfigurationRoutes = require("./routes/admin/hr-configuration.routes");
const ownersAdminRoutes = require("./routes/admin/owners.routes");
const subscriptionsAdminRoutes = require("./routes/admin/subscriptions.routes");
const documentsAdminRoutes = require("./routes/admin/documents.routes");
const smsRemindersAdminRoutes = require("./routes/admin/sms-reminders.routes");

app.use(apiRoutes, dashboardAdminRoutes);
app.use(apiRoutes, restaurantsAdminRoutes);
app.use(apiRoutes, skelloImportRoutes);
app.use(apiRoutes, hrConfigurationRoutes);
app.use(apiRoutes, ownersAdminRoutes);
app.use(apiRoutes, subscriptionsAdminRoutes);
app.use(apiRoutes, documentsAdminRoutes);
app.use(apiRoutes, smsRemindersAdminRoutes);

// OWNER
const restaurantsRoutes = require("./routes/restaurants.routes");
const hoursRoutes = require("./routes/hours.routes");
const contactRoutes = require("./routes/contact.routes");
const dishesRoutes = require("./routes/dishes.routes");
const newsRoutes = require("./routes/news.routes");
const giftsRoutes = require("./routes/gifts.routes");
const giftCardOrdersRoutes = require("./routes/gift-card-orders.routes");
const drinksRoutes = require("./routes/drinks.routes");
const winesRoutes = require("./routes/wines.routes");
const ownersRoutes = require("./routes/owners.routes");
const menusRoutes = require("./routes/menus.routes");
const transactionsRoutes = require("./routes/transactions.routes");
const reservationsRoutes = require("./routes/reservations.routes");
const employeesRoutes = require("./routes/employees.routes");
const notificationsRoutes = require("./routes/notifications.routes");
const pushSubscriptionRoutes = require("./routes/push-subscription.routes");
const customersRoutes = require("./routes/customers.routes");
const floorplansRoutes = require("./routes/floorplans.routes");
const timeClockRoutes = require("./routes/time-clock.routes");
const takeAwayRoutes = require("./routes/take-away.routes");
const smsRemindersRoutes = require("./routes/sms-reminders.routes");
const callSenseRoutes = require("./routes/callsense.routes");

app.use(apiRoutes, restaurantsRoutes);
app.use(apiRoutes, hoursRoutes);
app.use(apiRoutes, contactRoutes);
app.use(apiRoutes, dishesRoutes);
app.use(apiRoutes, newsRoutes);
app.use(apiRoutes, giftsRoutes);
app.use(apiRoutes, giftCardOrdersRoutes);
app.use(apiRoutes, drinksRoutes);
app.use(apiRoutes, winesRoutes);
app.use(apiRoutes, ownersRoutes);
app.use(apiRoutes, menusRoutes);
app.use(apiRoutes, transactionsRoutes);
app.use(apiRoutes, reservationsRoutes);
app.use(apiRoutes, employeesRoutes);
app.use(apiRoutes, notificationsRoutes);
app.use(apiRoutes, pushSubscriptionRoutes);
app.use(apiRoutes, customersRoutes);
app.use(apiRoutes, floorplansRoutes);
app.use(apiRoutes, timeClockRoutes);
app.use(apiRoutes, takeAwayRoutes);
app.use(apiRoutes, smsRemindersRoutes);
app.use(apiRoutes, callSenseRoutes);

// HACCP
const fridge_temperature = require("./routes/health-control-plan/fridge-temperature.routes");
const preheat_temperature = require("./routes/health-control-plan/preheat-temperature.routes");
const postheat_temperature = require("./routes/health-control-plan/postheat-temperature.routes");
const service_temperature = require("./routes/health-control-plan/service-temperature.routes");
const generic_temperature = require("./routes/health-control-plan/generic-temperature.routes");
const reception_delivery = require("./routes/health-control-plan/reception-delivery.routes");
const inventory_lot = require("./routes/health-control-plan/inventory-lot.routes");
const recipe_batches = require("./routes/health-control-plan/recipe-batches.routes");
const oil_change = require("./routes/health-control-plan/oil-change.routes");
const cleaning_task = require("./routes/health-control-plan/cleaning-task.routes");
const pest_control = require("./routes/health-control-plan/pest-control.routes");
const allergen_incidents = require("./routes/health-control-plan/allergen-incidents.routes");
const microbiology = require("./routes/health-control-plan/microbiology.routes");
const non_conformity = require("./routes/health-control-plan/non-conformity.routes");
const supplier_certificate = require("./routes/health-control-plan/suppliers-certificates.routes");
const recalls = require("./routes/health-control-plan/recalls.routes");
const calibration = require("./routes/health-control-plan/calibration.routes");
const training_sessions = require("./routes/health-control-plan/training-sessions.routes");
const maintenance = require("./routes/health-control-plan/maintenance.routes");
const waste_entries = require("./routes/health-control-plan/waste-entries.routes");
const health_mesures = require("./routes/health-control-plan/health-mesures.routes");
const cooking_equipments = require("./routes/health-control-plan/cooking-equipments.routes");
const zones = require("./routes/health-control-plan/zone.routes");
const haccp_report = require("./routes/health-control-plan/haccp-report.routes");

app.use(apiRoutes, fridge_temperature);
app.use(apiRoutes, preheat_temperature);
app.use(apiRoutes, postheat_temperature);
app.use(apiRoutes, service_temperature);
app.use(apiRoutes, generic_temperature);
app.use(apiRoutes, reception_delivery);
app.use(apiRoutes, inventory_lot);
app.use(apiRoutes, recipe_batches);
app.use(apiRoutes, oil_change);
app.use(apiRoutes, cleaning_task);
app.use(apiRoutes, pest_control);
app.use(apiRoutes, allergen_incidents);
app.use(apiRoutes, microbiology);
app.use(apiRoutes, non_conformity);
app.use(apiRoutes, supplier_certificate);
app.use(apiRoutes, recalls);
app.use(apiRoutes, calibration);
app.use(apiRoutes, training_sessions);
app.use(apiRoutes, maintenance);
app.use(apiRoutes, waste_entries);
app.use(apiRoutes, health_mesures);
app.use(apiRoutes, cooking_equipments);
app.use(apiRoutes, zones);
app.use(apiRoutes, haccp_report);

// ÉCOUTE DU PORT
server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
