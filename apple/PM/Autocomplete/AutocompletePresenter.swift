import SwiftUI
import SeferBrand
#if os(macOS)
import AppKit

/// The list under the cursor of an `NSTextView`: a panel of its own, so no parent clips it, which never takes the keyboard.
@MainActor
final class AutocompletePresenter {
    private(set) var panel: NSPanel?
    private var monitor: Any?
    private static let width: CGFloat = 340

    func show(_ autocomplete: Autocomplete, under textView: NSTextView, choose: @escaping (Int) -> Void) {
        guard autocomplete.isOpen, let token = autocomplete.token, let window = textView.window else { return hide() }
        let height = AutocompleteList.height(of: autocomplete.items.count)
        let panel = self.panel ?? {
            let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = true
            self.panel = panel
            return panel
        }()
        let list = AnyView(AutocompleteList(autocomplete: autocomplete, choose: choose).frame(width: Self.width).brandTheme(.pm))
        if let hosting = panel.contentView as? NSHostingView<AnyView> { hosting.rootView = list } else { panel.contentView = NSHostingView(rootView: list) }
        let caret = textView.firstRect(forCharacterRange: NSRange(location: token.range.location, length: 0), actualRange: nil)
        let screen = window.screen?.visibleFrame
        var origin = NSPoint(x: caret.minX - 12, y: caret.minY - 4 - height)
        if let screen {
            if origin.y < screen.minY { origin.y = caret.maxY + 4 }
            origin.x = min(origin.x, screen.maxX - Self.width - 8)
        }
        panel.setFrame(NSRect(origin: origin, size: NSSize(width: Self.width, height: height)), display: true)
        if panel.parent !== window {
            panel.parent?.removeChildWindow(panel)
            window.addChildWindow(panel, ordered: .above)
        }
        // Esc closes the list before anything else takes it (a sheet's Cancel).
        if monitor == nil {
            monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak autocomplete, weak textView] event in
                guard event.keyCode == 53, let autocomplete, autocomplete.isOpen, event.window === textView?.window else { return event }
                autocomplete.dismiss()
                return nil
            }
        }
    }

    func hide() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        guard let panel else { return }
        panel.parent?.removeChildWindow(panel)
        panel.orderOut(nil)
    }
}
#else
import UIKit

/// The list above the keyboard of a `UITextView`, so neither the keyboard nor a parent hides it.
@MainActor
final class AutocompletePresenter {
    private final class Bar: UIInputView {
        var height: CGFloat = 0 { didSet { if height != oldValue { invalidateIntrinsicContentSize() } } }
        override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: height) }
    }

    private var bar: Bar?
    private var hosting: UIHostingController<AnyView>?
    /// Three rows and a bit, so it shows there is more.
    private static let limit: CGFloat = AutocompleteList.rowHeight * 3.5 + 6

    func show(_ autocomplete: Autocomplete, under textView: UITextView, choose: @escaping (Int) -> Void) {
        guard autocomplete.isOpen else { return hide(from: textView) }
        let list = AnyView(AutocompleteList(autocomplete: autocomplete, maxHeight: Self.limit, choose: choose)
            .padding(.horizontal, 8).padding(.vertical, 4).brandTheme(.pm))
        let bar = self.bar ?? {
            let bar = Bar(frame: .zero, inputViewStyle: .default)
            bar.allowsSelfSizing = true
            let hosting = UIHostingController(rootView: list)
            hosting.view.backgroundColor = .clear
            hosting.view.translatesAutoresizingMaskIntoConstraints = false
            bar.addSubview(hosting.view)
            NSLayoutConstraint.activate([
                hosting.view.leadingAnchor.constraint(equalTo: bar.leadingAnchor), hosting.view.trailingAnchor.constraint(equalTo: bar.trailingAnchor),
                hosting.view.topAnchor.constraint(equalTo: bar.topAnchor), hosting.view.bottomAnchor.constraint(equalTo: bar.bottomAnchor)
            ])
            self.bar = bar
            self.hosting = hosting
            return bar
        }()
        hosting?.rootView = list
        let height = AutocompleteList.height(of: autocomplete.items.count, limit: Self.limit) + 8
        let resized = bar.height != height
        bar.height = height
        if textView.inputAccessoryView !== bar {
            textView.inputAccessoryView = bar
            textView.reloadInputViews()
        } else if resized {
            textView.reloadInputViews()
        }
    }

    func hide(from textView: UITextView) {
        guard textView.inputAccessoryView != nil else { return }
        textView.inputAccessoryView = nil
        textView.reloadInputViews()
    }
}
#endif
