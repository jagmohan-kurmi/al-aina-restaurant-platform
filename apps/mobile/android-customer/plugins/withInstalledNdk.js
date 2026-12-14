const { withProjectBuildGradle } = require("expo/config-plugins");

const ndkVersion = "28.2.13676358";

module.exports = function withInstalledNdk(config) {
  return withProjectBuildGradle(config, (modConfig) => {
    const contents = modConfig.modResults.contents;
    const assignment = `ext.ndkVersion = "${ndkVersion}"`;
    if (!contents.includes(assignment)) {
      const marker = 'apply plugin: "expo-root-project"';
      if (!contents.includes(marker)) {
        throw new Error("Could not find the Expo root project plugin marker for the Android NDK override.");
      }
      modConfig.modResults.contents = contents.replace(marker, `${assignment}\n${marker}`);
    }
    return modConfig;
  });
};
