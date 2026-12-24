const mongoose = require("mongoose");

const permissionSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    moduleKey: { type: String, required: true, trim: true, index: true },
    moduleLabel: { type: String, required: true, trim: true },
    submoduleKey: { type: String, required: true, trim: true },
    submoduleLabel: { type: String, required: true, trim: true },
    route: { type: String, required: true, trim: true },
    apiPrefixes: { type: [String], default: [] },
    order: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("RbacPermission", permissionSchema);
