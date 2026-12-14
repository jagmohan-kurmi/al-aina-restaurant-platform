const apiBaseUrl = String(process.env.EXPO_PUBLIC_API_BASE_URL || "http://10.0.2.2:4173").trim();
if (process.env.EAS_BUILD_PROFILE && !apiBaseUrl.startsWith("https://")) {
  throw new Error("EAS Android builds require EXPO_PUBLIC_API_BASE_URL to use HTTPS.");
}

module.exports = {
  expo: {
    name: "Al Aina",
    slug: "al-aina-customer",
    version: "1.0.0",
    orientation: "portrait",
    userInterfaceStyle: "dark",
    icon: "./assets/icon.png",
    newArchEnabled: true,
    android: {
      package: "com.alaina.restaurant",
      versionCode: 1,
      softwareKeyboardLayoutMode: "resize",
      permissions: ["INTERNET"],
      adaptiveIcon: {
        backgroundColor: "#0B0D0E",
        foregroundImage: "./assets/adaptive-icon.png"
      }
    },
    plugins: [
      "expo-font",
      ["expo-build-properties", {
        android: {
          usesCleartextTraffic: apiBaseUrl.startsWith("http://"),
          buildToolsVersion: "36.0.0"
        }
      }],
      "./plugins/withInstalledNdk"
    ]
  }
};
