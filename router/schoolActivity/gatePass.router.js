const express = require("express");
const router = express.Router();
const auth = require("../../auth/auth");
const ctrl = require("../../controller/schoolActivity/gatePass.controller");

const ROLES = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "RECEPTIONIST"];

router.get("/", auth(ROLES), ctrl.getAll);
router.post("/", auth(ROLES), ctrl.create);
router.put("/:id", auth(ROLES), ctrl.update);
router.patch("/:id/return", auth(ROLES), ctrl.markReturn);
router.patch("/:id/status", auth(ROLES), ctrl.updateStatus);
router.delete("/:id", auth(ROLES), ctrl.remove);

module.exports = router;
