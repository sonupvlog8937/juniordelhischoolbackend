const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getSectionwiseAttendanceReport,
} = require("../controller/sectionwiseAttendanceReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getSectionwiseAttendanceReport);

module.exports = router;
