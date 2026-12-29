package com.getinfinitary.app

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.PhoneTaskFacts
import com.getinfinitary.kit.PhoneWords
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/**
 * INF-17015's goal: on the phones a review's risk level reads in the phone's language, such as risque faible in
 * French, as the desktop's feed words it through riskLow, riskMedium and riskHigh. The task is the desktop's own
 * recorded reading of a review with findings, at each level the desktop records (`reviewRiskSchema`).
 */
@RunWith(RobolectricTestRunner::class)
class PhoneReviewRiskTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val reviewed by lazy {
        StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list.single { it["name"].text == "dropped after failing" }["row"]!!.jsonObject
    }

    private fun reviewWords(tag: String, risk: String): String? {
        RuntimeEnvironment.setQualifiers(if ('-' in tag) "b+${tag.replace('-', '+')}" else tag)
        PhoneWords.source = ResourceWords(context.resources, context.packageName)
        val delivery = JsonObject(reviewed.getValue("delivery").jsonObject + ("reviewRisk" to JsonPrimitive(risk)))
        return PhoneTaskFacts.delivery(PhoneTask.read(JsonObject(reviewed + ("delivery" to delivery))))?.review?.words
    }

    @Test
    fun wordsAReviewsRiskLevelInThePhonesLanguage() {
        val said = mapOf(
            "en" to listOf("findings · risk low", "findings · risk medium", "findings · risk high"),
            "fr" to listOf("constats · risque faible", "constats · risque moyen", "constats · risque élevé"),
            "pt-BR" to listOf("com apontamentos · risco baixo", "com apontamentos · risco médio", "com apontamentos · risco alto"),
            "es" to listOf("hallazgos · riesgo bajo", "hallazgos · riesgo medio", "hallazgos · riesgo alto"),
            "pl" to listOf("ustalenia · ryzyko niskie", "ustalenia · ryzyko średnie", "ustalenia · ryzyko wysokie"),
            "zh-Hans" to listOf("有待修复 · 风险 低", "有待修复 · 风险 中", "有待修复 · 风险 高"),
            "ja" to listOf("指摘あり · リスク 低", "指摘あり · リスク 中", "指摘あり · リスク 高"),
        )
        for ((tag, words) in said) {
            for ((risk, want) in listOf("low", "medium", "high").zip(words)) assertEquals("$tag $risk", want, reviewWords(tag, risk))
        }
    }
}
