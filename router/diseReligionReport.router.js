const express = require("express");
const authMiddleware = require("../auth/auth");
const { getDiseReligionReport } = require("../controller/diseReligionReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getDiseReligionReport);

module.exports = router;
