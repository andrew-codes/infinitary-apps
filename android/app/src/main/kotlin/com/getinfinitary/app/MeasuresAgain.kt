package com.getinfinitary.app

import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.node.LayoutModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidateMeasurement
import androidx.compose.ui.unit.Constraints

/**
 * Has the layout given [measuresAgain] measure again on request, so it lets go of a child Compose measured into it on the
 * child's way out.
 *
 * A view that holds focus as its AndroidView leaves composition, as a card's body does after a press, makes Android ask
 * the window to focus again while Compose is still removing it. Compose 1.13 answers by searching down from the leaving
 * view, and a pager on the way reaches beyond its pages by measuring them at once (the beyond-bounds layout ends in
 * `remeasureSync`). The card's scrolling column, measured then, keeps the leaving child among the children it places, and
 * nothing asks it to measure again once the child is gone, so its next placement, such as a scroll, places a node with no
 * owner and Compose throws "LayoutNode should be attached to an owner" (INF-16622).
 *
 * The AndroidView's `onRelease` runs once Compose has applied the removal and before any later placement, so calling
 * [now] from it drops the child whatever made the body leave.
 */
internal class MeasuresAgain {
    private var node: MeasuresAgainNode? = null

    fun now() {
        node?.takeIf { it.isAttached }?.invalidateMeasurement()
    }

    internal fun attach(node: MeasuresAgainNode) {
        this.node = node
    }

    internal fun detach(node: MeasuresAgainNode) {
        if (this.node === node) this.node = null
    }
}

internal fun Modifier.measuresAgain(on: MeasuresAgain): Modifier = this then MeasuresAgainElement(on)

private data class MeasuresAgainElement(val on: MeasuresAgain) : ModifierNodeElement<MeasuresAgainNode>() {
    override fun create() = MeasuresAgainNode(on)

    override fun update(node: MeasuresAgainNode) = node.follow(on)
}

internal class MeasuresAgainNode(private var on: MeasuresAgain) : Modifier.Node(), LayoutModifierNode {
    fun follow(next: MeasuresAgain) {
        if (next === on) return
        on.detach(this)
        on = next
        if (isAttached) next.attach(this)
    }

    override fun onAttach() = on.attach(this)

    override fun onDetach() = on.detach(this)

    override fun MeasureScope.measure(measurable: Measurable, constraints: Constraints): MeasureResult {
        val placeable = measurable.measure(constraints)
        return layout(placeable.width, placeable.height) { placeable.place(0, 0) }
    }
}
