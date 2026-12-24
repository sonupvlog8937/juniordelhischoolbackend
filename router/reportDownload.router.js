const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/reportDownload.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER"];

router.get("/options", authMiddleware(roles), controller.getOptions);
router.get("/", authMiddleware(roles), controller.list);
router.post("/", authMiddleware(roles), controller.requestReport);
router.get("/:id/download", authMiddleware(roles), controller.downloadCsv);

module.exports = router;
