const mongoose = require("mongoose");

const actionSchema = new mongoose.Schema(
  {
    view: { type: Boolean, default: false },
    add: { type: Boolean, default: false },
    edit: { type: Boolean, default: false },
    delete: { type: Boolean, default: false },
    approve: { type: Boolean, default: false },
    reject: { type: Boolean, default: false },
    export: { type: Boolean, default: false },
    import: { type: Boolean, default: false },
    print: { type: Boolean, default: false },
  },
  { _id: false }
);

const rolePermissionSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    role: { type: mongoose.Schema.ObjectId, ref: "RbacRole", required: true, index: true },
    roleKey: { type: String, required: true, trim: true, lowercase: true },
    moduleKey: { type: String, required: true, trim: true },
    submoduleKey: { type: String, required: true, trim: true },
    actions: { type: actionSchema, default: () => ({}) },
  },
  { timestamps: true }
);

rolePermissionSchema.index({ school: 1, role: 1, submoduleKey: 1 }, { unique: true });
rolePermissionSchema.index({ school: 1, roleKey: 1 });

module.exports = mongoose.model("RbacRolePermission", rolePermissionSchema);
