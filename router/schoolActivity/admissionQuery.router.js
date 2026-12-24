const express = require("express");
const router = express.Router();
const auth = require("../../auth/auth");
const ctrl = require("../../controller/schoolActivity/admissionQuery.controller");

const ROLES = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "RECEPTIONIST"];

router.get("/", auth(ROLES), ctrl.getAll);
router.get("/qr", auth(ROLES), ctrl.getQrInfo);
router.post("/send-message", auth(ROLES), ctrl.sendMessage);
router.post("/", auth(ROLES), ctrl.create);
router.put("/:id", auth(ROLES), ctrl.update);
router.patch("/:id/status", auth(ROLES), ctrl.updateStatus);
router.delete("/:id", auth(ROLES), ctrl.remove);

module.exports = router;
