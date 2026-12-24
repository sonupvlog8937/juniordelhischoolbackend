const express = require("express");
const authMiddleware = require("../auth/auth");
const { getDiseCategoryReport } = require("../controller/diseCategoryReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getDiseCategoryReport);

module.exports = router;
