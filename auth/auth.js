// middleware/authMiddleware.js
const jwt = require('jsonwebtoken');
const { enforceApiRbac } = require('../middleware/rbac.middleware');

const authMiddleware = (roles = []) => {
  return (req, res, next) => {
    let token = req.header('Authorization');

    // Handle both "Bearer token" and direct token formats
    if (token && token.startsWith('Bearer ')) {
      token = token.replace('Bearer ', '');
    }

    if (!token) {
      return res.status(401).json({ success: false, message: 'No token, authorization denied' });
    }

    try {
      const decoded = jwt.verify(token, process.env.JWTSECRET);
      req.user = decoded;

      const isSchoolPortalAccount =
        Boolean(req.user?.schoolId) &&
        ["STUDENT", "PARENT"].includes(
          String(req.user?.portalRole || req.user?.role || "").toUpperCase()
        );

      const roleAllowed =
        !roles.length ||
        roles.includes(req.user.role) ||
        (roles.includes("SCHOOL") && isSchoolPortalAccount);

      if (!roleAllowed) {
        return res.status(403).json({ success: false, message: 'Access denied' });
      }

      return enforceApiRbac(req, res, next);
    } catch (error) {
      return res.status(401).json({ success: false, message: 'Token is not valid' });
    }
  };
};

module.exports = authMiddleware;
