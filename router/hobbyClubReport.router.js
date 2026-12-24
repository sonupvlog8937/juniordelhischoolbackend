const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getHobbyClubFilters,
  getHobbyClubReport,
} = require("../controller/hobbyClubReport.controller");

const router = express.Router();

router.get("/filters", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getHobbyClubFilters);
router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getHobbyClubReport);

module.exports = router;
