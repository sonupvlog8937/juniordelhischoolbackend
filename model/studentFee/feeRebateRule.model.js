const mongoose = require("mongoose");

// Fee Rebate / ADB Rule - discount or rebate applied on fee heads
const feeRebateRuleSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    name: { type: String, required: true, trim: true },
    code: { type: String, default: "", trim: true },
    criteriaType: {
      type: String,
      enum: ["Student Type", "Gender", ""],
      default: "Student Type",
    },
    criteriaValue: { type: String, default: "", trim: true },
    rebateType: {
      type: String,
      enum: ["Percentage", "Fixed Amount"],
      default: "Percentage",
    },
    value: { type: Number, required: true, default: 0, min: 0 },
    applicableTo: {
      type: String,
      enum: ["All", "Fee Type", "Fee Group", "Class"],
      default: "All",
    },
    feeHead: { type: String, default: "", trim: true },
    feeType: { type: String, default: "", trim: true },
    feeGroup: { type: String, default: "", trim: true },
    className: { type: String, default: "", trim: true },
    session: { type: String, default: "", trim: true },
    maxLimit: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ["Active", "Inactive"], default: "Active" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

feeRebateRuleSchema.index({ school: 1, status: 1 });

module.exports = mongoose.model("FeeRebateRule", feeRebateRuleSchema);
