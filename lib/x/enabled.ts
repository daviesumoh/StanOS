// Every X feature (sign-in with X, connecting X to import follows, @StanOS's X DMs) runs on Luke's
// paid X developer account, so all of it is off unless X_ENABLED=on. Keys alone don't turn it on.
export const xOn = () => process.env.X_ENABLED?.trim() === "on"
