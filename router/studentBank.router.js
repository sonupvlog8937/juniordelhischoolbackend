const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/studentBank.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "STUDENT", "PARENT"];

router.get("/my-wallet", authMiddleware(roles), controller.myWallet);
router.get("/students/search", authMiddleware(roles), controller.searchStudents);
router.post("/wallets/credit", authMiddleware(roles), controller.creditWallet);
router.patch("/wallets/:id/status", authMiddleware(roles), controller.updateWalletStatus);
router.get("/wallets/:id/transactions", authMiddleware(roles), controller.getWalletTransactions);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
