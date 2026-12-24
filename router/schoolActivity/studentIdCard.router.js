const express = require("express");
const router = express.Router();
const auth = require("../../auth/auth");
const ctrl = require("../../controller/schoolActivity/studentIdCard.controller");

const ROLES = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "RECEPTIONIST"];

// Settings + card data routes (no generic CRUD)
router.get("/settings", auth(ROLES), ctrl.getSettings);
router.put("/settings", auth(ROLES), ctrl.saveSettings);
router.get("/students", auth(ROLES), ctrl.getStudents);
router.get("/card-data/:id", auth(ROLES), ctrl.getCardData);

module.exports = router;
