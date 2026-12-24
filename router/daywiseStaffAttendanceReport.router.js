const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getDaywiseStaffAttendanceReport,
} = require("../controller/daywiseStaffAttendanceReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getDaywiseStaffAttendanceReport);

module.exports = router;
