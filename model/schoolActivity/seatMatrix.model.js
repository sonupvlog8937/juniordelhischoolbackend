const mongoose = require("mongoose");

const seatMatrixSchema = new mongoose.Schema(
  {
    school:      { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    session:     { type: String, required: true, trim: true },
    className:   { type: String, required: true, trim: true },
    section:     { type: String, required: true, trim: true },
    totalSeats:  { type: Number, default: 0 },
    filled:      { type: Number, default: 0 },
    available:   { type: Number, default: 0 }, // computed in pre-save: totalSeats - filled (min 0)
    status:      { type: String, enum: ["Open", "Full", "Closed"], default: "Open" },
  },
  { timestamps: true }
);

seatMatrixSchema.pre("save", function (next) {
  const filled = Number(this.filled) || 0;
  const total = Number(this.totalSeats) || 0;
  this.available = Math.max(total - filled, 0);
  next();
});

seatMatrixSchema.index(
  { school: 1, session: 1, className: 1, section: 1 },
  { unique: true }
);

module.exports = mongoose.model("ActivitySeatMatrix", seatMatrixSchema);
