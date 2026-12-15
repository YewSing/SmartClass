// google-services.json (Firebase) is not in git. EAS cloud builds get it from the file variable
// GOOGLE_SERVICES_JSON; local builds use the file beside app.json.
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? config.android.googleServicesFile,
  },
})
