import CoreGraphics
import Darwin
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

private enum CaptureError: Int32, Error {
    case windowUnavailable = 3
    case enumerationFailed = 4
    case invalidGeometry = 5
    case captureFailed = 6
    case windowChanged = 7
    case imageUnavailable = 8
}

private struct WindowReceipt: Encodable {
    let pid: Int32
    let window_id: CGWindowID
    let width: Int
    let height: Int
}

@main
struct RetainedCandidateWindowCapture {
    private static func visibleWindow(_ pid: Int32) async throws -> SCWindow {
        let content: SCShareableContent
        do {
            content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        } catch {
            throw CaptureError.enumerationFailed
        }
        let windows = content.windows.filter {
            $0.owningApplication?.processID == pid
                && $0.owningApplication?.bundleIdentifier == "com.seradotcom.motionwright"
                && $0.windowLayer == 0
        }
        guard windows.count == 1, let window = windows.first else {
            throw CaptureError.windowUnavailable
        }
        return window
    }

    private static func capture(_ pid: Int32, path: URL) async throws -> WindowReceipt {
        let window = try await visibleWindow(pid)
        let size = window.frame.size
        guard size.width >= 300, size.height >= 200, size.width <= 4096, size.height <= 4096 else {
            throw CaptureError.invalidGeometry
        }
        let scale = min(1, 1600 / max(size.width, size.height))
        let configuration = SCStreamConfiguration()
        configuration.width = Int((size.width * scale).rounded())
        configuration.height = Int((size.height * scale).rounded())
        configuration.showsCursor = false
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let image: CGImage
        do {
            image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
        } catch {
            throw CaptureError.captureFailed
        }
        let after = try await visibleWindow(pid)
        guard after.windowID == window.windowID, after.frame == window.frame else {
            throw CaptureError.windowChanged
        }

        let png = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(png, UTType.png.identifier as CFString, 1, nil) else {
            throw CaptureError.imageUnavailable
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination), png.length <= 8 * 1024 * 1024 else {
            throw CaptureError.imageUnavailable
        }
        try (png as Data).write(to: path, options: .withoutOverwriting)
        return WindowReceipt(pid: pid, window_id: window.windowID, width: image.width, height: image.height)
    }

    static func main() async {
        guard CommandLine.arguments.count == 3,
              let pid = Int32(CommandLine.arguments[1]), pid > 1 else {
            exit(1)
        }
        guard CGPreflightScreenCaptureAccess() else {
            exit(2)
        }
        do {
            let receipt = try await capture(pid, path: URL(fileURLWithPath: CommandLine.arguments[2]))
            FileHandle.standardOutput.write(try JSONEncoder().encode(receipt))
        } catch let error as CaptureError {
            exit(error.rawValue)
        } catch {
            exit(8)
        }
    }
}
