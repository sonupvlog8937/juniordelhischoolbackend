const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/importExport.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "PARENT", "STUDENT"];

router.post("/student-data/import", authMiddleware(roles), controller.importStudentData);
router.post("/student-biometric/import", authMiddleware(roles), controller.importStudentBiometric);
router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
