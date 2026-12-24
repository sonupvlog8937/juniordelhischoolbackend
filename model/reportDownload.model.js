const mongoose = require("mongoose");

const reportDownloadSchema = new mongoose.Schema(
  {
    school: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "School",
      required: true,
      index: true,
    },
    reportType: {
      type: String,
      required: true,
      enum: ["complaint-book", "fee-collected", "fee-receipt-wise", "student-list"],
    },
    reportLabel: {
      type: String,
      required: true,
      trim: true,
    },
    session: {
      type: String,
      default: "Current",
      trim: true,
    },
    resolvedSession: {
      type: String,
      default: "",
      trim: true,
    },
    studentStatus: {
      type: [String],
      default: ["currentlystudying"],
    },
    startDate: {
      type: String,
      default: "",
      trim: true,
    },
    endDate: {
      type: String,
      default: "",
      trim: true,
    },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    requestedByName: {
      type: String,
      default: "ADMIN",
      trim: true,
    },
    status: {
      type: String,
      enum: ["Waiting", "Processing", "Ready", "Failed"],
      default: "Waiting",
      index: true,
    },
    rowsCount: {
      type: Number,
      default: 0,
    },
    fileName: {
      type: String,
      default: "",
      trim: true,
    },
    csvContent: {
      type: String,
      default: "",
      select: false,
    },
    errorMessage: {
      type: String,
      default: "",
      trim: true,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

reportDownloadSchema.index({ school: 1, createdAt: -1 });
reportDownloadSchema.index({ school: 1, status: 1, createdAt: 1 });

module.exports = mongoose.model("ReportDownload", reportDownloadSchema);
