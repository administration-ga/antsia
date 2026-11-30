"use client"

/**
 * use-messages-layout — ce que la messagerie déduit du réseau courant : vues, espace de travail,
 * page hébergée (`engineMessagesLayout`, `@antsia/api/messages-presentation`).
 *
 * Les surfaces de la messagerie lisent CETTE dérivation, jamais `navigation` directement : la
 * présentation `"workspace"` déclarée par l'application (DIASPORA.GA) sert la page en vues sans
 * changer la navigation du réseau ; sans elle, la dérivation rend exactement les lectures
 * historiques (`navigation === "destinations"`, géométrie adaptative retenue).
 *
 * Des crochets, et non un appel direct de la fonction pure dans les composants : leur valeur est
 * tenue pour immuable par le compilateur React, qui préserve ainsi les mémorisations voisines.
 */
import { engineMessagesLayout, type EngineMessagesLayout } from "@antsia/api/messages-presentation"
import { useNetwork, useNetworkNavigationLayout } from "@antsia/api/network"

/** La dérivation lue dans le contexte du réseau (navigation et géométrie RETENUES). */
export function useMessagesLayout(): EngineMessagesLayout {
	const { messagesPresentation, navigation, navigationLayout } = useNetwork()
	return engineMessagesLayout({ messagesPresentation, navigation, navigationLayout })
}

/**
 * La dérivation de la PAGE Messages (`IcomMessagesPage`) : la géométrie adaptative retenue y est
 * celle que la page suit déjà (`useNetworkNavigationLayout`), avec la présentation déclarée.
 */
export function useMessagesPageLayout(): EngineMessagesLayout {
	const { messagesPresentation, navigation } = useNetwork()
	const { adaptive } = useNetworkNavigationLayout()
	return engineMessagesLayout({ messagesPresentation, navigation, navigationLayout: adaptive ? "adaptive" : "classic" })
}
