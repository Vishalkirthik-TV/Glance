# Glance Windows pointer

The current Glance extension uses its web-based Head pointer mode. No native helper registration is needed for that mode. These steps document the earlier Windows implementation.

The optional Windows pointer mode moves the real mouse using MediaPipe head tracking. The camera stays in Chrome. The native helper receives only relative motion and button events.

## Setup

1. Build the extension and reload your existing unpacked Glance in Chrome.
2. Open **Windows head pointer** from the Glance side panel. Click **Copy Glance extension ID**.
3. From PowerShell in the root of the repository, register the helper for this Chrome profile. Pass the copied ID.

    powershell -File .\extension\desktop-pointer\Register-GlancePointer.ps1 -ExtensionId YOUR_EXTENSION_ID

   The helper uses .NET 9. The source build uses the .NET 9 SDK. Registration writes the host manifest path to the current user's Chrome native messaging registry key.

4. Return to the Windows pointer window and click **Start**. Allow the native connection and camera. Capture the three head positions shown in the window.

Turn or tilt your head to move the pointer. Keep the other eye open when you wink. A left wink left-clicks, a right wink right-clicks, and two deliberate blinks with both eyes produce one left click. Brief natural blinks are ignored.

Keep the Windows pointer window visible. Click **Stop**, close the window, or press **Ctrl+Alt+F8** from any Windows app to stop.

To unregister the helper, remove the current user's registration. This does not affect the extension.

    Remove-Item -LiteralPath HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.glance.desktop_pointer
