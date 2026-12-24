const mongoose = require("mongoose");
const formidable = require("formidable");

const toId = (id) => new mongoose.Types.ObjectId(id);

const parsePagination = (query) => {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 10, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
};

const paginationMeta = (total, page, limit) => ({
  total,
  page,
  limit,
  pages: Math.max(Math.ceil(total / limit), 1),
});

// Parse multipart form (formidable v3). Returns { fields, files } with
// fields flattened to plain strings and files as single objects.
const parseMultipart = (req) =>
  new Promise((resolve, reject) => {
    const form = new formidable.IncomingForm({ multiples: false, keepExtensions: true });
    form.parse(req, (err, fields, files) => {
      if (err) return reject(err);
      const flatFields = {};
      for (const [k, v] of Object.entries(fields)) {
        flatFields[k] = Array.isArray(v) ? v[0] : v;
      }
      const flatFiles = {};
      for (const [k, v] of Object.entries(files)) {
        flatFiles[k] = Array.isArray(v) ? v[0] : v;
      }
      resolve({ fields: flatFields, files: flatFiles });
    });
  });

const isMultipart = (req) =>
  (req.headers["content-type"] || "").includes("multipart/form-data");

const firstFilePath = (file) => file && (file.filepath || file.path);

module.exports = { toId, parsePagination, paginationMeta, parseMultipart, isMultipart, firstFilePath };
