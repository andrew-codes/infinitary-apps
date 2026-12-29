package com.getinfinitary.kit

/**
 * Where a panel's `openSettings` opens the phone's Settings, the iPhone kit's `PhoneSettingsPlace` (docs/android.md,
 * "Panels"): a section the phone has, by the desktop's id, and for Automation or Projects the page of the rule or project
 * its item names. A section the phone does not have is no place at all.
 */
data class PhoneSettingsPlace(val section: Section, val detail: Detail?) {
    enum class Section { Computer, About, Appearance, Projects, Intelligence, Runbooks, Usage, Automation, Integrations, Community }

    sealed interface Detail {
        data class Rule(val id: String) : Detail
        data class Project(val id: String) : Detail
    }

    companion object {
        /**
         * The desktop's id for each section the phone has (`SETTINGS_SECTION_NAMES` in src/shared/showActions.ts): every one
         * is the phone's own name but three. The desktop registers Intelligence as `subscriptions`; its General holds the
         * version the phone keeps in About, and its Devices the computers the phone lists on the computer's own page.
         */
        private val SECTIONS = mapOf(
            "general" to Section.About, "appearance" to Section.Appearance, "projects" to Section.Projects,
            "subscriptions" to Section.Intelligence, "runbooks" to Section.Runbooks, "usage" to Section.Usage,
            "automation" to Section.Automation, "integrations" to Section.Integrations, "devices" to Section.Computer,
            "community" to Section.Community,
        )

        /** The item that names a kept job in Automation (`KEPT_ITEM_PREFIX` in src/shared/keptJobs.ts); the phone lists no kept jobs. */
        private const val KEPT_PREFIX = "kept:"

        fun of(section: String, item: String?): PhoneSettingsPlace? {
            val known = SECTIONS[section] ?: return null
            val detail = when {
                item == null -> null
                known == Section.Automation && !item.startsWith(KEPT_PREFIX) -> Detail.Rule(item)
                known == Section.Projects -> Detail.Project(item)
                else -> null
            }
            return PhoneSettingsPlace(known, detail)
        }
    }
}
