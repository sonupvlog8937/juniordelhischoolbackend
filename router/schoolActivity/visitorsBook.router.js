const express = require("express");
const router = express.Router();
const auth = require("../../auth/auth");
const ctrl = require("../../controller/schoolActivity/visitorsBook.controller");

const ROLES = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "RECEPTIONIST"];

router.get("/", auth(ROLES), ctrl.getAll);
router.get("/qr", auth(ROLES), ctrl.getQrInfo);
router.post("/", auth(ROLES), ctrl.create);
router.put("/:id", auth(ROLES), ctrl.update);
router.patch("/:id/checkout", auth(ROLES), ctrl.checkout);
router.delete("/:id", auth(ROLES), ctrl.remove);

module.exports = router;
