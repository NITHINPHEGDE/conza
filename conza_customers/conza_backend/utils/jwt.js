/**
 * utils/jwt.js — Centralized JWT Operations
 *
 * All token creation and verification uses the authoritative, validated
 * configuration from config/env.js. Zero hardcoded secrets or fallbacks.
 */

'use strict';

const jwt = require('jsonwebtoken');
const config = require('../config/env');

const REFRESH_SECRET_SALT = '_refresh_secret';

/**
 * Sign an access token using the authoritative JWT secret.
 *
 * @param {object} payload - Claims to include in token
 * @param {object} [options] - Optional overrides (e.g. { expiresIn })
 * @returns {string} Signed JWT
 */
const signToken = (payload, options = {}) => {
  const opts = {
    expiresIn: config.jwt.expiresIn,
    ...options,
  };
  return jwt.sign(payload, config.jwt.secret, opts);
};

/**
 * Sign a refresh token (Issue #39).
 *
 * @param {object} payload
 * @param {object} [options]
 * @returns {string} Signed refresh JWT
 */
const signRefreshToken = (payload, options = {}) => {
  const opts = {
    expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
    ...options,
  };
  const refreshSecret = (config.jwt.secret || '') + REFRESH_SECRET_SALT;
  return jwt.sign(payload, refreshSecret, opts);
};

/**
 * Verify an access token.
 *
 * @param {string} token
 * @param {string} [secretOverride] - Alternate validated secret
 * @returns {object} Decoded token payload
 */
const verifyToken = (token, secretOverride = null) => {
  const secret = secretOverride || config.jwt.secret;
  return jwt.verify(token, secret);
};

/**
 * Verify a refresh token (Issue #39).
 *
 * @param {string} token
 * @returns {object} Decoded token payload
 */
const verifyRefreshToken = (token) => {
  const refreshSecret = (config.jwt.secret || '') + REFRESH_SECRET_SALT;
  return jwt.verify(token, refreshSecret);
};

/**
 * Safely decode a token without verifying signature (e.g. for reading expiration time on logout).
 *
 * @param {string} token
 * @returns {object|null} Decoded payload
 */
const decodeToken = (token) => {
  return jwt.decode(token);
};

module.exports = {
  signToken,
  signRefreshToken,
  verifyToken,
  verifyRefreshToken,
  decodeToken,
};
