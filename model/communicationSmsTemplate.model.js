const mongoose = require("mongoose");

const communicationSmsTemplateSchema = new mongoose.Schema({
  school: { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
  templateType: { type: String, enum: ["system", "custom"], required: true },
  key: { type: String, default: "" },
  name: { type: String, required: true, trim: true },
  category: { type: String, default: "" },
  content: { type: String, required: true },
  dltTemplateId: { type: String, default: "" },
  active: { type: Boolean, default: true },
}, { timestamps: true });

communicationSmsTemplateSchema.index({ school: 1, templateType: 1, createdAt: -1 });
communicationSmsTemplateSchema.index(
  { school: 1, key: 1 },
  { unique: true, partialFilterExpression: { templateType: "system" } }
);

module.exports = mongoose.model("CommunicationSmsTemplate", communicationSmsTemplateSchema);
