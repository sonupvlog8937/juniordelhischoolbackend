const mongoose = require("mongoose");
const { getAcademicSession } = require("../../utils/academicSession");

const postalSchema = new mongoose.Schema(
  {
    school:       { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    postalNo:     { type: Number }, // auto-incremented per school
    type:         { type: String, enum: ["Received", "Sent"], required: true },
    fromTitle:    { type: String, required: true, trim: true },
    toTitle:      { type: String, required: true, trim: true },
    referenceNo:  { type: String, trim: true, default: "" },
    note:         { type: String, trim: true, default: "" },
    date:         { type: Date, default: Date.now },
    status:       { type: String, enum: ["Active", "Inactive"], default: "Active" },
    session:      { type: String, default: getAcademicSession },
  },
  { timestamps: true }
);

postalSchema.pre("save", async function (next) {
  if (this.isNew) {
    const last = await this.constructor
      .findOne({ school: this.school })
      .sort({ postalNo: -1 })
      .select("postalNo");
    this.postalNo = (last?.postalNo ?? 0) + 1;
  }
  next();
});

postalSchema.index({ school: 1, postalNo: -1 });
postalSchema.index({ school: 1, date: -1 });

module.exports = mongoose.model("ActivityPostal", postalSchema);
