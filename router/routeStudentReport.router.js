const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getRouteStudentFilters,
  getRouteStudentReport,
} = require("../controller/routeStudentReport.controller");

const router = express.Router();

router.get("/filters", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getRouteStudentFilters);
router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getRouteStudentReport);

module.exports = router;
