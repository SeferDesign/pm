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
