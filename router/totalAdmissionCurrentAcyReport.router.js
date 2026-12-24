const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getTotalAdmissionCurrentAcyFilters,
  getTotalAdmissionCurrentAcyReport,
} = require("../controller/totalAdmissionCurrentAcyReport.controller");

const router = express.Router();

router.get("/filters", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getTotalAdmissionCurrentAcyFilters);
router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getTotalAdmissionCurrentAcyReport);

module.exports = router;
