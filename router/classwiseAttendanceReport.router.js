const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getClasswiseAttendanceReport,
} = require("../controller/classwiseAttendanceReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getClasswiseAttendanceReport);

module.exports = router;
