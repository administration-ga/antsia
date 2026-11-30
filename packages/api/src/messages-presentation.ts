/**
 * La PRÉSENTATION DE MESSAGES que l'application déclare — même famille que `postPresentation`,
 * `feedPresentation` et `storiesPresentation`, jamais un droit (ADR « Messages dans la coque »
 * de DIASPORA.GA, 30/11/2026).
 *
 *  · `"bricks"` (défaut) : la messagerie historique selon la navigation — briques d'iCom et sa
 *    barre basse sous la navigation par volets, page en vues sous la navigation par destinations
 *    (antsia.ga). Une application qui ne déclare rien la garde, sans aucun changement.
 *  · `"workspace"` : la page Messages en VUES (Discussions, Appels quand l'application en
 *    propose), liste et détail selon la largeur, HÉBERGÉE par la coque de l'application : ni
 *    barre iCom, ni lien de sortie (« Retour au fil », « Mon profil »), ni vue Statuts ni vue
 *    Contacts ; la carte ne se rend pas sous l'adresse de la messagerie et part rétractée quand
 *    rien n'est mémorisé.
 *
 * Module PUR, sans React : `network.tsx` le réexporte, et les surfaces le lisent par ce chemin
 * (`@antsia/api/messages-presentation`) pour que la dérivation reste la même partout.
 * Aucune donnée, aucun droit ni aucune garde ne dépend de cette valeur.
 */
import type { EngineNavigation, EngineNavigationLayout } from "./network"

export type EngineMessagesPresentation = "bricks" | "workspace"

/**
 * La présentation RETENUE : `"workspace"` seulement sur demande explicite de l'application.
 * Rien de déclaré ou valeur inconnue : les briques historiques, à l'identique.
 */
export function resolveEngineMessagesPresentation(requested: EngineMessagesPresentation | undefined): EngineMessagesPresentation {
  return requested === "workspace" ? "workspace" : "bricks"
}

/** Ce que la messagerie en déduit : les trois questions que ses surfaces se posent. */
export interface EngineMessagesLayout {
  /** Messages se lit en VUES (page `IcomMessagesPage`) : navigation par destinations, ou `"workspace"` déclaré. */
  views: boolean
  /** Liste et détail selon la largeur utile : destinations ADAPTATIVES, ou `"workspace"` déclaré. */
  workspace: boolean
  /** La page est HÉBERGÉE par la coque de l'application : `"workspace"` déclaré. */
  hosted: boolean
}

/**
 * La dérivation unique. `navigation` et `navigationLayout` sont celles RETENUES par le
 * `NetworkProvider` (contexte) : une géométrie `"adaptive"` retenue n'existe que sous la
 * navigation par destinations (`resolveEngineNavigationLayout`).
 */
export function engineMessagesLayout(input: {
  messagesPresentation?: EngineMessagesPresentation
  navigation?: EngineNavigation
  navigationLayout?: EngineNavigationLayout
}): EngineMessagesLayout {
  const hosted = resolveEngineMessagesPresentation(input.messagesPresentation) === "workspace"
  return {
    views: input.navigation === "destinations" || hosted,
    workspace: input.navigationLayout === "adaptive" || hosted,
    hosted,
  }
}
