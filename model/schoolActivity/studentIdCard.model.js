const mongoose = require("mongoose");

const studentIdCardSchema = new mongoose.Schema(
  {
    school:       { type: mongoose.Schema.ObjectId, ref: "School", required: true, unique: true, index: true },
    fields: {
      type: mongoose.Schema.Types.Mixed,
      default: {
        idNo: true,
        admissionNo: true,
        dob: true,
        bloodGroup: true,
        houseName: true,
        logo: true,
        rteLabel: false,
      },
    },
    sizes: {
      type: mongoose.Schema.Types.Mixed,
      default: {
        photoWidth: 100,
        photoHeight: 120,
        detailFontSize: 12,
      },
    },
    background: { type: String, default: "default" },
    updatedBy:  { type: mongoose.Schema.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("ActivityIdCardSettings", studentIdCardSchema);
