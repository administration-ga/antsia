"use client"

/**
 * IM-09 — les BADGES DE CONFIANCE du correspondant, en signes, après son nom :
 * dans la ligne de la liste des Messages et dans l'en-tête d'une conversation à deux.
 *
 * Les badges sont CALCULÉS par le serveur à chaque lecture (étiquette du
 * correspondant, `counterpartLabel`) : l'écran ne fait que les dire. Même règle
 * que l'identité d'une publication (`signalBadges`) : « Communauté » seul ne
 * distingue personne et ne s'affiche pas ; rien à dire, rien de rendu.
 *
 * Un signe par badge — Vérifié par la coche des chartes, Officiel par l'écu,
 * Agent public par l'édifice —, son NOM lu par les lecteurs d'écran (`sr-only`)
 * et en info-bulle : la forme ne porte jamais seule l'information.
 */

import type { Badge } from "@antsia/social-domain/badges"
import { BadgeCheck, Landmark, ShieldCheck, type LucideIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { badgeLabelKey, signalBadges } from "../../components/identity/post-identity"

/** Le signe de chaque badge qui dit quelque chose ; « Communauté » n'en a pas. */
const BADGE_SIGNS: Readonly<Record<Badge, LucideIcon | null>> = Object.freeze({
	verified: BadgeCheck,
	official: ShieldCheck,
	public_agent: Landmark,
	community: null,
})

/** Les badges à rendre en signes, dans l'ordre du serveur, dédoublonnés. */
export function counterpartBadgeSigns(badges: readonly Badge[] | null | undefined): Badge[] {
	return signalBadges({ badges }).filter((badge) => BADGE_SIGNS[badge] !== null)
}

export function CounterpartBadges({
	badges,
	size = 14,
}: {
	/** Les badges CALCULÉS par le serveur ; absents (moteur antérieur) : rien. */
	badges: readonly Badge[] | null | undefined
	size?: number
}) {
	const { t } = useTranslation("messagerie")
	const signs = counterpartBadgeSigns(badges)
	if (signs.length === 0) return null
	return (
		<span className="msg-badge-signs" data-slot="counterpart-badges">
			{signs.map((badge) => {
				const Sign = BADGE_SIGNS[badge]
				if (Sign === null) return null
				const label = t(badgeLabelKey(badge))
				return (
					<span key={badge} className="msg-badge-sign" data-badge={badge} title={label}>
						<Sign aria-hidden="true" size={size} strokeWidth={2.2} />
						<span className="sr-only">{label}</span>
					</span>
				)
			})}
		</span>
	)
}
