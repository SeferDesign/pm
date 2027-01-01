import SwiftUI
import SeferBrand

/// One day laid out by the clock: calendar events in grey, planned work in colour; anything that overlaps sits side by side.
/// Events marked Free are a dashed outline over the plan: they are not booked time, so work goes over them.
/// An hour of padding on each side of the work day. `compact` drops the hour labels, for a narrow column beside others.
struct DayTimeline: View {
    var events: [PlanEvent]
    var blocks: [PlanBlock]
    var start: String
    var end: String
    /// Time kept clear for lunch, drawn like a free event.
    var lunch: PlanSpan? = nil
    var compact = false
    /// Tapping an event ignores it (or counts it again). Nil: events are only shown.
    var onEvent: ((PlanEvent) -> Void)?
    /// With this, a block can be dragged up or down (on iPhone and iPad after a short press) and is told where it was dropped, as minutes into
    /// its day. It snaps to five minutes and stays inside the day on view.
    var onMoveBlock: ((PlanBlock, Int) -> Void)? = nil
    /// With this, the top and bottom edge of a block can be dragged to change when it starts or how long it is (the other edge stays); told the new
    /// start (minutes into the day) and length. `placement` judges the new span the same way.
    var onResizeBlock: ((PlanBlock, Int, Int) -> Void)? = nil
    /// How a block fares starting at a time: held so it would run past midnight it shows red (and the drop is refused); over time that is not free, or
    /// on another block, it is only outlined in amber with a note, and the drop is allowed (overlapping blocks are drawn side by side).
    var placement: ((PlanBlock, Int) -> PlanDrag.Placement)? = nil
    /// The calm Plan page: taller hours, blocks in the accent's wash with their times, events as gray.
    var calm = false
    /// A block's context menu.
    var menu: ((PlanBlock) -> AnyView)? = nil
    /// The block being dragged and where it would land now.
    @State private var dragged: Dragged?
    /// The block under the pointer (the Mac): only it shows the handles on its edges.
    @State private var hovered: String?

    private struct Dragged: Equatable { var id: String; var start: Int; var minutes: Int; var edge: PlanDrag.Edge?; var how: PlanDrag.Placement }

    private var pixelsPerHour: CGFloat { calm ? 64 : 56 }
    /// The calendar's own coordinates, which stay put while a block is resized. An edge handle moves with its block, so measuring a drag in the handle's
    /// own coordinates would shift under the pointer with every step and make the block jitter.
    private static let space = "plan-timeline"
    private let minHeight: CGFloat = 20

    private enum Item { case event(PlanEvent), block(PlanBlock) }

    var body: some View {
        let from = max((Clock.minutes(start) - 30) / 60 * 60, 0)
        let to = min((Clock.minutes(end) + 30 + 59) / 60 * 60, 24 * 60)
        let hours = Array(stride(from: from, through: to, by: 60))
        let labelWidth: CGFloat = calm ? 64 : compact ? 0 : 46
        func y(_ minutes: Int) -> CGFloat { CGFloat(min(max(minutes, from), to) - from) / 60 * pixelsPerHour }
        func span(_ startLocal: String, _ endLocal: String) -> (top: CGFloat, height: CGFloat, visible: Bool) {
            let a = Clock.minutes(startLocal)
            let b = Clock.day(endLocal) > Clock.day(startLocal) ? 24 * 60 : Clock.minutes(endLocal)
            return (y(a), max(y(b) - y(a), minHeight), b > from && a < to)
        }
        let ignored = events.filter { $0.ignored == true && !$0.allDay && span($0.startLocal, $0.endLocal).visible }
        var freeSpans: [(id: String, label: String, top: CGFloat, height: CGFloat)] = events.filter { $0.free == true && $0.ignored != true && !$0.allDay && span($0.startLocal, $0.endLocal).visible }.map { event in
            let place = span(event.startLocal, event.endLocal)
            return ("f\(event.id)", "\(event.title), free", place.top, place.height)
        }
        if let lunch, span(lunch.startLocal, lunch.endLocal).visible {
            let place = span(lunch.startLocal, lunch.endLocal)
            freeSpans.append(("lunch", "Lunch", place.top, place.height))
        }
        let items: [(item: Item, id: String, top: CGFloat, height: CGFloat)] =
            events.filter { $0.busy && $0.ignored != true && !$0.allDay && span($0.startLocal, $0.endLocal).visible }.map { event in
                let place = span(event.startLocal, event.endLocal)
                return (.event(event), "e\(event.id)", place.top, place.height)
            } + blocks.map { block in
                let place = span(block.startLocal, block.endLocal)
                return (.block(block), "b\(block.id)", place.top, place.height)
            }
        let lanes = Lanes.layout(items.map { (top: Double($0.top), bottom: Double($0.top + $0.height)) })
        return GeometryReader { proxy in
            let width = max(proxy.size.width - labelWidth, 0)
            ZStack(alignment: .topLeading) {
                ForEach(hours, id: \.self) { minutes in
                    if calm {
                        HStack(spacing: 12) {
                            Text(Self.hourLabel(minutes, first: minutes == from)).font(BrandFont.sized(11)).foregroundStyle(Theme.tertiary).frame(width: 44, alignment: .trailing)
                            Rectangle().fill(Theme.divider.opacity(0.7)).frame(height: 1)
                        }
                        .frame(height: 10)
                        .offset(y: y(minutes) - 5)
                    } else {
                    HStack(spacing: 4) {
                        if !compact { Text(Clock.label(Clock.text(minutes))).font(BrandFont.sized(10)).foregroundStyle(Theme.tertiary).frame(width: 40, alignment: .trailing) }
                        Rectangle().fill(Theme.divider).frame(height: 1)
                    }
                    .offset(y: y(minutes) - 5)
                    }
                }
                // An ignored event takes no room in the plan: only a faint outline of its hour is left.
                ForEach(ignored) { event in
                    let place = span(event.startLocal, event.endLocal)
                    RoundedRectangle(cornerRadius: 4).strokeBorder(Theme.divider.opacity(0.8), style: StrokeStyle(lineWidth: 1, dash: [3, 2]))
                        .frame(width: width, height: place.height)
                        .offset(x: labelWidth, y: place.top)
                        .allowsHitTesting(false)
                }
                ForEach(Array(items.enumerated()), id: \.element.id) { index, entry in
                    let lane = lanes[index]
                    let laneWidth = width / CGFloat(lane.lanes)
                    let live = liveSpan(entry.item, top: entry.top, height: entry.height, y: y)
                    Group {
                        switch entry.item {
                        case .event(let event): eventView(event, height: entry.height)
                        case .block(let block): blockView(block, height: live.height, alone: lane.lanes == 1, from: from, to: to)
                        }
                    }
                    .frame(width: max(laneWidth - 2, 0), height: live.height, alignment: .topLeading)
                    .offset(x: labelWidth + laneWidth * CGFloat(lane.lane), y: live.top)
                    .zIndex(isDragged(entry.item) ? 1 : 0)
                    .gesture(blockDrag(entry.item, from: from, to: to), including: onMoveBlock != nil && isBlock(entry.item) ? .all : .subviews)
                }
                // Not booked time: an outline over the plan, so it shows even where work is booked over it.
                // Where a block or event sits over it, the label goes to the bottom corner on a solid chip, clear of that block's
                // own title, and a span too short to hold both shows only its outline.
                ForEach(freeSpans, id: \.id) { entry in
                    let covered = items.contains { $0.top < entry.top + entry.height && $0.top + $0.height > entry.top }
                    Group {
                        if !covered {
                            Text(entry.label).font(BrandFont.sized(12, weight: .medium)).foregroundStyle(Theme.secondary).lineLimit(max(Int((entry.height - 4) / 15), 1))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                        } else if entry.height >= 40 {
                            Text(entry.label).font(BrandFont.sized(11, weight: .medium)).foregroundStyle(Theme.secondary).lineLimit(1)
                                .padding(.horizontal, 4)
                                .background(Theme.canvas.opacity(0.9), in: RoundedRectangle(cornerRadius: 3))
                                .padding(2)
                        }
                    }
                        .frame(width: width, height: entry.height, alignment: covered ? .bottomTrailing : .topTrailing)
                        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Theme.secondary.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
                        .offset(x: labelWidth, y: entry.top)
                        .allowsHitTesting(false)
                }
            }
        }
        .frame(height: CGFloat(to - from) / 60 * pixelsPerHour, alignment: .topLeading)
        .coordinateSpace(name: Self.space)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("The day's calendar and planned work")
    }

    /// "8 AM", "9", … "12 PM", "1": the half of the day only where it starts.
    static func hourLabel(_ minutes: Int, first: Bool) -> String {
        let hour = minutes / 60 % 24
        let twelve = hour % 12 == 0 ? 12 : hour % 12
        return first || hour % 12 == 0 ? "\(twelve) \(hour < 12 ? "AM" : "PM")" : "\(twelve)"
    }

    /// "9:30 – 12:00".
    static func times(_ startLocal: String, _ endLocal: String) -> String {
        [startLocal, endLocal].map { local in
            let minutes = Clock.minutes(local)
            let hour = minutes / 60 % 12
            return "\(hour == 0 ? 12 : hour):\(String(format: "%02d", minutes % 60))"
        }
        .joined(separator: " – ")
    }

    private func isBlock(_ item: Item) -> Bool {
        if case .block = item { return true }
        return false
    }

    private func isDragged(_ item: Item) -> Bool {
        if case .block(let block) = item { return dragged?.id == block.id }
        return false
    }

    /// Where a block is drawn: its own place, or the one it would land on while it is dragged or resized.
    private func liveSpan(_ item: Item, top: CGFloat, height: CGFloat, y: (Int) -> CGFloat) -> (top: CGFloat, height: CGFloat) {
        if case .block(let block) = item, let dragged, dragged.id == block.id {
            return (y(dragged.start), max(y(dragged.start + dragged.minutes) - y(dragged.start), minHeight))
        }
        return (top, height)
    }

    /// Follows the pointer: the block, or one of its edges (`edge`), moved by `translation` points. The plan changes when it is dropped.
    private func follow(_ block: PlanBlock, edge: PlanDrag.Edge?, translation: CGFloat, from: Int, to: Int) {
        let delta = Double(translation) / Double(pixelsPerHour) * 60
        let start = Clock.minutes(block.startLocal)
        let landed: (start: Int, minutes: Int)
        if let edge { landed = PlanDrag.resized(start: start, minutes: block.minutes, edge: edge, moved: delta, from: from, to: to) }
        else { landed = (PlanDrag.start(start, moved: delta, minutes: block.minutes, from: from, to: to), block.minutes) }
        var changed = block
        changed.minutes = landed.minutes
        let next = Dragged(id: block.id, start: landed.start, minutes: landed.minutes, edge: edge, how: placement?(changed, landed.start) ?? .ok)
        if next != dragged { dragged = next }
    }

    private func drop(_ block: PlanBlock) {
        let landed = dragged
        dragged = nil
        guard let landed, landed.id == block.id, landed.start != Clock.minutes(block.startLocal) || landed.minutes != block.minutes else { return }
        if landed.edge == nil { onMoveBlock?(block, landed.start) } else { onResizeBlock?(block, landed.start, landed.minutes) }
    }

    /// The gesture that moves a block (none for an event).
    private func blockDrag(_ item: Item, from: Int, to: Int) -> some Gesture {
        let block: PlanBlock? = { if case .block(let block) = item { return block }; return nil }()
        #if os(macOS)
        return DragGesture(minimumDistance: 4)
            .onChanged { if let block { follow(block, edge: nil, translation: $0.translation.height, from: from, to: to) } }
            .onEnded { _ in if let block { drop(block) } }
        #else
        // A touch that starts on a block first has to rest a moment, so a swipe over the calendar still scrolls the page.
        return LongPressGesture(minimumDuration: 0.25)
            .sequenced(before: DragGesture(minimumDistance: 0))
            .onChanged { value in if let block, case .second(true, let drag?) = value { follow(block, edge: nil, translation: drag.translation.height, from: from, to: to) } }
            .onEnded { _ in if let block { drop(block) } }
        #endif
    }

    /// The strip along a block's top or bottom edge that resizes it.
    private func edgeHandle(_ block: PlanBlock, _ edge: PlanDrag.Edge, from: Int, to: Int) -> some View {
        #if os(macOS)
        let thickness: CGFloat = 12
        #else
        let thickness: CGFloat = 16
        #endif
        // A small pill on the edge, so it is plain that the edge can be pulled.
        #if os(macOS)
        let shown = hovered == block.id || dragged?.id == block.id
        #else
        let shown = true
        #endif
        return Capsule().fill(Theme.secondary).frame(width: 32, height: 4).opacity(shown ? 1 : 0)
            .frame(maxWidth: .infinity, minHeight: thickness, maxHeight: thickness, alignment: edge == .top ? .top : .bottom)
            .padding(.vertical, 1)
            .contentShape(Rectangle())
            .onHover { inside in if inside { hovered = block.id } }
            #if os(macOS)
            .pointerStyle(.rowResize)
            #endif
            .gesture(DragGesture(minimumDistance: 2, coordinateSpace: .named(Self.space))
                .onChanged { follow(block, edge: edge, translation: $0.translation.height, from: from, to: to) }
                .onEnded { _ in drop(block) })
            .accessibilityHidden(true)
    }

    private func eventView(_ event: PlanEvent, height: CGFloat) -> some View {
        Text(event.title).font(calm ? BrandFont.sized(13) : BrandFont.sized(12, weight: .medium)).foregroundStyle(Theme.secondary).lineLimit(max(Int((height - 4) / 15), 1))
            .padding(.horizontal, calm ? 12 : 6).padding(.vertical, calm ? 6 : 2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(calm ? Theme.hover : Theme.canvas, in: RoundedRectangle(cornerRadius: calm ? BrandLayout.radiusMedium : Theme.radiusSmall))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(calm ? .clear : Theme.divider, lineWidth: 1))
            .padding(.vertical, calm ? 1 : 0)
            .contentShape(Rectangle())
            .onTapGesture { onEvent?(event) }
            .help("\(event.title) (\(Clock.label(event.startLocal))–\(Clock.label(event.endLocal)))" + (onEvent == nil ? "" : ". Click to ignore it (your calendar is not changed)"))
    }

    private func helpText(_ block: PlanBlock) -> String {
        var text = block.title
        if let reason = block.reason { text += ": \(Clock.localize(reason))" }
        if block.pinned == true { text += ". Locked: a re-run keeps it here" }
        if onMoveBlock != nil { text += ". Drag to move it" }
        if onResizeBlock != nil { text += ", or its top or bottom edge to change when it starts or ends" }
        return text
    }

    private func blockView(_ block: PlanBlock, height: CGFloat, alone: Bool, from: Int, to: Int) -> some View {
        let held = dragged?.id == block.id ? dragged : nil
        // Red or amber while it is held over a bad place; else its client's color, and the accent when it has none.
        let warning: Color? = held?.how == .blocked ? Theme.danger : (held?.how == .busy || held?.how == .overlap) ? Theme.inProgress : nil
        let tint = warning ?? Color(hex: block.clientColor) ?? Theme.accent
        let note: String? = held.map { "\(Clock.label(Clock.text($0.start)))–\(Clock.label(Clock.text($0.start + $0.minutes)))" + ($0.how == .overlap ? ", overlaps another block" : $0.how == .busy ? ", not free time" : $0.how == .blocked ? ", past midnight" : "") }
        // Under the title: whose it is where the title does not already say, else its times where there is room.
        let client = calm ? nil : block.client.flatMap { block.title.localizedCaseInsensitiveContains($0) ? nil : block.clientAbbreviation ?? $0 }
        let radius = calm ? BrandLayout.radiusMedium : Theme.radiusSmall
        return VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .top, spacing: 4) {
                Text(block.title).font(calm ? BrandFont.sized(13, weight: .semibold) : BrandFont.sized(12, weight: .medium)).foregroundStyle(Theme.primary).lineLimit(max(Int((height - (client == nil ? 4 : 20)) / 15), 1))
                if block.pinned == true || block.onCalendar {
                    Spacer(minLength: 0)
                    if block.onCalendar { Lucide("calendar-check", size: 11).padding(.top, 1).accessibilityLabel("On your calendar") }
                    if block.pinned == true { Lucide("lock", size: 11).padding(.top, 1).accessibilityLabel("Locked") }
                }
            }
            if let note { Text(note).font(BrandFont.sized(11)) }
            else if let client, height > 36 { Text(client).font(BrandFont.sized(11)).lineLimit(1) }
            else if height > 36 && !compact && alone { Text(calm ? Self.times(block.startLocal, block.endLocal) : "\(Clock.label(block.startLocal))–\(Clock.label(block.endLocal))").font(calm ? BrandFont.sized(12) : BrandFont.sized(11)) }
        }
        .foregroundStyle(warning ?? Theme.secondary)
        .padding(.horizontal, calm ? 12 : 8).padding(.top, calm ? (height < 36 ? 4 : 7) : onResizeBlock == nil || height < 32 ? 3 : 8).padding(.bottom, 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(calm ? (warning.map { $0.opacity(0.14) } ?? Theme.accentSoft) : tint.opacity(0.14), in: RoundedRectangle(cornerRadius: radius))
        .background(Theme.canvas, in: RoundedRectangle(cornerRadius: radius))
        .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(warning ?? .clear, lineWidth: 1))
        .padding(.vertical, calm ? 1 : 0)
        .contextMenu { if let menu { menu(block) } }
        .onHover { inside in if inside { hovered = block.id } else if hovered == block.id { hovered = nil } }
        .overlay(alignment: .top) { if onResizeBlock != nil { edgeHandle(block, .top, from: from, to: to) } }
        .overlay(alignment: .bottom) { if onResizeBlock != nil { edgeHandle(block, .bottom, from: from, to: to) } }
        .help(helpText(block))
    }
}
