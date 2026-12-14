const express = require("express");
const router = express.Router();
const authenticateToken = require("../middleware/authentificate-token");
const { authorizeRestaurantAccess } = require("../middleware/authorize-restaurant-access");

const contentAccess = authorizeRestaurantAccess({ requiredOption: "news", paramName: "id" });
router.use("/restaurants/:id/news", authenticateToken, contentAccess);
const { isPublicNews, publicationPatch, validNewsOrder, orderedNews } = require("../services/shared/news-publication.service");

function managerResponse(restaurant) {
  return { _id:restaurant._id, news: orderedNews(restaurant, {includePrivate:true}) };
}

function validatePublication(req, res, next) {
  try {
    req.publication = publicationPatch(req.body);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
  next();
}

const cloudinary = require("cloudinary").v2;
const multer = require("multer");
const streamifier = require("streamifier");

const RestaurantModel = require("../models/restaurant.model");

// Configuration de Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Configuration de multer pour stocker les images en mémoire
const storage = multer.memoryStorage();
const upload = multer({ storage });

// Fonction pour uploader une image depuis un buffer sur Cloudinary
const uploadFromBuffer = (buffer, folder) => {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder, format: "webp" },
      (error, result) => {
        if (result) {
          resolve(result);
        } else {
          reject(error);
        }
      }
    );
    streamifier.createReadStream(buffer).pipe(stream);
  });
};

// ADD NEWS
router.post(
  "/restaurants/:id/news",
  upload.single("image"),
  validatePublication,
  async (req, res) => {
    const restaurantId = req.params.id;
    const { title, description } = req.body;
    const imageFile = req.file;

    try {
      let imageUrl = null;
      let imagePublicId = null;

      // Si une image est présente, la télécharger sur Cloudinary
      if (imageFile) {
        const cloudinaryResponse = await uploadFromBuffer(
          imageFile.buffer,
          `Gusto_Workspace/restaurants/${restaurantId}`
        );
        imageUrl = cloudinaryResponse.secure_url;
        imagePublicId = cloudinaryResponse.public_id;
      }

      // Créer la nouvelle actualité
      const newNews = {
        title,
        description,
        image: imageUrl,
        imagePublicId: imagePublicId,
        ...req.publication,
        published_at: req.publication.scheduledAt || new Date(),
      };

      // Ajouter l'actualité au restaurant
      const restaurant = await RestaurantModel.findByIdAndUpdate(
        restaurantId,
        { $push: { news: newNews } },
        { new: true }
      ).select("news newsManualOrder");

      // Vérifier si le restaurant existe
      if (!restaurant) {
        return res.status(404).json({ message: "Restaurant not found" });
      }

      res.status(200).json({
        message: "News added successfully",
        restaurant: managerResponse(restaurant),
      });
    } catch (error) {
      console.error("Error adding news:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  }
);

// GET SINGLE NEWS BY ID
router.get("/news/:newsId", async (req, res) => {
  const { newsId } = req.params;

  try {
    // Rechercher le restaurant contenant la news avec cet ID
    const restaurant = await RestaurantModel.findOne({
      "news._id": newsId,
    }).select("news newsManualOrder");

    // Vérifier si le restaurant existe
    if (!restaurant) {
      return res.status(404).json({ message: "Restaurant not found." });
    }

    // Trouver la *news* spécifique dans le tableau *news* du restaurant
    const news = restaurant.news.find((n) => n._id.toString() === newsId);

    res.set("Cache-Control", "no-store");
    if (!news || !isPublicNews(news)) {
      return res.status(404).json({ message: "News not found." });
    }

    // Retourner les données de la *news*
    res.status(200).json({ news });
  } catch (error) {
    console.error("Error fetching news:", error);
    res.status(500).json({ message: "Server error. Please try again later." });
  }
});

router.put("/restaurants/:id/news/order", async (req, res, next) => {
  try {
    const { ids } = req.body;
    const current = await RestaurantModel.findById(req.params.id).select("news._id").lean();
    if (!current || !validNewsOrder(current.news, ids)) {
      return res.status(400).json({ message: "Classement incomplet ou invalide." });
    }
    // Réordonner la version courante sans écraser une édition concurrente.
    const positions = new Map(current.news.map((item, index) => [String(item._id), index]));
    const expected = { _id: current._id, news: { $size: ids.length } };
    current.news.forEach((item, i) => { expected[`news.${i}._id`] = item._id; });
    const ordered = ids.map((id) => ({ $arrayElemAt: ["$news", positions.get(id)] }));
    const restaurant = await RestaurantModel.findOneAndUpdate(
      expected,
      [{ $set: { news: ordered, newsManualOrder: true, __v: { $add: [{ $ifNull: ["$__v", 0] }, 1] } } }],
      { new: true },
    ).select("news");
    if (!restaurant) return res.status(409).json({message:"Liste modifiée, rechargez la page."});
    return res.json({news: restaurant.news});
  } catch (error) {
    next(error);
  }
});

// UPDATE NEWS
router.put(
  "/restaurants/:id/news/:newsId",
  upload.single("image"),
  validatePublication,
  async (req, res) => {
    const restaurantId = req.params.id;
    const newsId = req.params.newsId;
    const { title, description, removeImage } = req.body;
    const imageFile = req.file;

    try {
      const restaurant = await RestaurantModel.findById(restaurantId).select("news newsManualOrder __v");

      if (!restaurant) {
        return res.status(404).json({ message: "Restaurant not found." });
      }

      const newsIndex = restaurant.news.findIndex(
        (n) => n._id.toString() === newsId
      );

      if (newsIndex === -1) {
        return res.status(404).json({ message: "News not found." });
      }

      if (title !== undefined) restaurant.news[newsIndex].title = title;
      if (description !== undefined)
        restaurant.news[newsIndex].description = description;
      const item = restaurant.news[newsIndex];
      const wasScheduled = item.scheduledAt && !isPublicNews(item);
      Object.assign(item, req.publication);
      if (item.scheduledAt) item.published_at = item.scheduledAt;
      else if (wasScheduled) item.published_at = new Date();

      // Suppression de l'image existante si `removeImage` est true
      if (removeImage === "true" && restaurant.news[newsIndex].imagePublicId) {
        await cloudinary.uploader.destroy(
          restaurant.news[newsIndex].imagePublicId
        );
        restaurant.news[newsIndex].image = null;
        restaurant.news[newsIndex].imagePublicId = null;
      }

      // Upload de la nouvelle image
      if (imageFile) {
        const oldImagePublicId = restaurant.news[newsIndex].imagePublicId;
        if (oldImagePublicId) {
          await cloudinary.uploader.destroy(oldImagePublicId);
        }

        const cloudinaryResponse = await uploadFromBuffer(
          imageFile.buffer,
          `Gusto_Workspace/restaurants/${restaurantId}`
        );
        restaurant.news[newsIndex].image = cloudinaryResponse.secure_url;
        restaurant.news[newsIndex].imagePublicId = cloudinaryResponse.public_id;
      }

      await restaurant.save();
      const updatedRestaurant = await RestaurantModel.findById(restaurantId).select("news newsManualOrder");

      res.status(200).json({
        message: "News updated successfully",
        restaurant: managerResponse(updatedRestaurant),
      });
    } catch (error) {
      console.error("Error updating news:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  }
);

// DELETE NEWS
router.delete("/restaurants/:id/news/:newsId", async (req, res) => {
  const restaurantId = req.params.id;
  const newsId = req.params.newsId;

  try {
    // Trouver le restaurant par son ID et s'assurer qu'il existe
    const restaurant = await RestaurantModel.findById(restaurantId);

    if (!restaurant) {
      return res.status(404).json({ message: "Restaurant not found." });
    }

    // Trouver la news spécifique dans le tableau de news
    const newsIndex = restaurant.news.findIndex(
      (n) => n._id.toString() === newsId
    );

    if (newsIndex === -1) {
      return res.status(404).json({ message: "News not found." });
    }

    // Récupérer le `imagePublicId` de la news pour supprimer l'image de Cloudinary
    const imagePublicId = restaurant.news[newsIndex].imagePublicId;

    // Supprimer l'image de Cloudinary si `imagePublicId` existe
    if (imagePublicId) {
      await cloudinary.uploader.destroy(imagePublicId);
    }

    // Supprimer la news du tableau `news`
    restaurant.news.splice(newsIndex, 1);

    // Sauvegarder les modifications dans la base de données
    await restaurant.save();

    // Renvoyer le restaurant mis à jour
    const updatedRestaurant = await RestaurantModel.findById(restaurantId).select("news newsManualOrder");

    res.status(200).json({
      message: "News deleted successfully",
      restaurant: managerResponse(updatedRestaurant),
    });
  } catch (error) {
    console.error("Error deleting news:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

module.exports = router;
