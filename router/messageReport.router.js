const express = require("express");
const authMiddleware = require("../auth/auth");
const { getMessageReport } = require("../controller/messageReport.controller");

const router = express.Router();

router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getMessageReport);

module.exports = router;
