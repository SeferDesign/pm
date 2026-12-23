import SwiftUI
import SeferUI

/// How a retainer's pace reads in a chip: over the retainer, ahead of pace, on track or behind.
struct RetainerPaceChip: View {
    var retainer: Retainer

    var body: some View {
        Chip(retainer.paceLabel, icon: retainer.over == true ? "triangle-alert" : retainer.pace == "ahead" ? "gauge" : "circle-check",
             tint: retainer.over == true ? Theme.danger : retainer.pace == "ahead" ? Theme.inProgress : Theme.secondary)
    }
}

/// A client's retainer in the Clients list: the time used so far out of the total, the slim bar with the pace line across it and a chip for
/// behind, on or ahead of pace. The pace's detail (where the period ends, the dates) is on the client's own page. A line saying so when Biz
/// could not be read.
struct ClientRetainerLine: View {
    var retainer: Retainer

    var body: some View {
        if retainer.available, let used = retainer.usedMinutes, let total = retainer.retainerMinutes {
            HStack(spacing: 10) {
                Text("\(Retainer.duration(used)) of \(Retainer.duration(total))").font(Theme.small).monospacedDigit().lineLimit(1).frame(width: 96, alignment: .leading)
                // No "Pace" label here: the chip beside it says behind, on or ahead.
                ProgressBar(value: Double(used) / Double(max(total, 1)), tint: retainer.over == true ? Theme.danger : Theme.accent, height: 8,
                            marker: Double(retainer.elapsedPercent ?? 0) / 100, label: "Retainer used",
                            valueText: "\(retainer.percent ?? 0) percent of the retainer used, \(retainer.elapsedPercent ?? 0) percent of the \(retainer.periodName) gone")
                    .frame(minWidth: 60)
                RetainerPaceChip(retainer: retainer).fixedSize().frame(width: 132, alignment: .trailing)
            }
        } else {
            Text("\(retainer.hours.map { String(format: "%g", $0) } ?? "")h a \(retainer.periodName), not read: \(retainer.reason ?? "Biz could not say")")
                .font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1)
        }
    }
}
