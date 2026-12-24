const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getHouseWiseStudentFilters,
  getHouseWiseStudentReport,
} = require("../controller/houseWiseStudentReport.controller");

const router = express.Router();

router.get("/filters", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getHouseWiseStudentFilters);
router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getHouseWiseStudentReport);

module.exports = router;
