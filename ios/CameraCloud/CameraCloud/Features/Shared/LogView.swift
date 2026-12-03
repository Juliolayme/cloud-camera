import SwiftUI

struct LogView: View {
    @ObservedObject private var buffer = Log.buffer
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List(Array(buffer.lines.enumerated()), id: \.offset) { i, line in
                    Text(line).font(.system(.caption2, design: .monospaced)).id(i)
                }
                .listStyle(.plain)
                .onAppear { if let last = buffer.lines.indices.last { proxy.scrollTo(last) } }
            }
            .navigationTitle("Nhật ký")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Đóng") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    ShareLink(item: buffer.lines.joined(separator: "\n")) { Image(systemName: "square.and.arrow.up") }
                }
            }
        }
    }
}
