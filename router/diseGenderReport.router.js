const express = require("express");
const authMiddleware = require("../auth/auth");
const { getDiseGenderReport } = require("../controller/diseGenderReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getDiseGenderReport);

module.exports = router;
