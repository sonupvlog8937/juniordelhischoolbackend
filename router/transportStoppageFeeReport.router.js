const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getTransportStoppageFeeFilters,
  getTransportStoppageFeeReport,
} = require("../controller/transportStoppageFeeReport.controller");

const router = express.Router();

router.get("/filters", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getTransportStoppageFeeFilters);
router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getTransportStoppageFeeReport);

module.exports = router;
