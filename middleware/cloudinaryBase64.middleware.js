const { uploadDataUrlToCloudinary } = require("../utils/cloudinaryUpload");

const IMAGE_DATA_URL_RX = /^data:image\/[a-z0-9.+-]+;base64,/i;
const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH"]);
const MAX_TRAVERSE_DEPTH = 12;

const FOLDER_RULES = [
  [/^\/api\/students?\b/i, "students"],
  [/^\/api\/(human-resource|teacher)\b/i, "staff"],
  [/^\/api\/school-activity\b/i, "school-activity"],
  [/^\/api\/website(?:-configuration)?\b/i, "website"],
  [/^\/api\/behaviour\b/i, "behaviour"],
  [/^\/api\/account\b/i, "account"],
  [/^\/api\/exam\b/i, "exam"],
  [/^\/api\/campus-feed\b/i, "campus-feed"],
  [/^\/api\/(master-config|school)\b/i, "school"],
  [/^\/api\/communicate\b/i, "communication"],
];

const resolveFolderFromPath = (reqPath = "") => {
  const clean = String(reqPath || "").split("?")[0];
  for (const [rx, folder] of FOLDER_RULES) {
    if (rx.test(clean)) return folder;
  }
  return "uploads";
};

const collectImageDataUrlSlots = (node, slots, depth = 0, seen = new WeakSet()) => {
  if (!node || typeof node !== "object" || depth > MAX_TRAVERSE_DEPTH) return;
  if (seen.has(node)) return;
  seen.add(node);

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      const val = node[i];
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (IMAGE_DATA_URL_RX.test(trimmed)) {
          slots.push({ parent: node, key: i, value: trimmed });
        }
      } else if (val && typeof val === "object") {
        collectImageDataUrlSlots(val, slots, depth + 1, seen);
      }
    }
    return;
  }

  for (const key of Object.keys(node)) {
    const val = node[key];
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (IMAGE_DATA_URL_RX.test(trimmed)) {
        slots.push({ parent: node, key, value: trimmed });
      }
    } else if (val && typeof val === "object") {
      collectImageDataUrlSlots(val, slots, depth + 1, seen);
    }
  }
};

const cloudinaryBase64Middleware = async (req, res, next) => {
  if (!MUTATION_METHODS.has(req.method) || !req.body || typeof req.body !== "object") {
    return next();
  }

  const slots = [];
  collectImageDataUrlSlots(req.body, slots);
  if (slots.length === 0) {
    return next();
  }

  const folder = resolveFolderFromPath(req.originalUrl || req.path);
  const uniqueUrls = [...new Set(slots.map((s) => s.value))];
  const urlMap = new Map();

  try {
    await Promise.all(
      uniqueUrls.map(async (dataUrl) => {
        const secureUrl = await uploadDataUrlToCloudinary(dataUrl, folder, "image");
        urlMap.set(dataUrl, secureUrl);
      })
    );

    for (const slot of slots) {
      if (urlMap.has(slot.value)) {
        slot.parent[slot.key] = urlMap.get(slot.value);
      }
    }

    return next();
  } catch (error) {
    console.error("cloudinaryBase64Middleware upload failed:", error?.message || error);
    return res.status(502).json({
      success: false,
      message: error?.message || "Failed to upload image to Cloudinary.",
    });
  }
};

module.exports = {
  cloudinaryBase64Middleware,
  resolveFolderFromPath,
  IMAGE_DATA_URL_RX,
};
