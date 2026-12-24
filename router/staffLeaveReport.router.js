const express = require("express");
const authMiddleware = require("../auth/auth");
const { getStaffLeaveReport } = require("../controller/staffLeaveReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getStaffLeaveReport);

module.exports = router;
