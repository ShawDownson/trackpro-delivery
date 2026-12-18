const bcrypt = require("bcryptjs");
const password = process.argv[2];
if (!password || password.length < 12) {
  console.error("Usage: node make-password-hash.js 'A-long-password-12+'");
  console.error("Choose a unique password of at least 12 characters.");
  process.exit(1);
}
bcrypt.hash(password, 12).then(hash => {
  console.log("\nADMIN_PASSWORD_HASH=" + hash + "\n");
  console.log("Copy this value into your hosting environment variables. Do not share it.");
});
