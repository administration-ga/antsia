"use client"

/**
 * La COUCHE DE COMMUNICATION du moteur, montée UNE fois par l'application, à une
 * position stable de l'arbre, sous `NetworkProvider` (doctrine d'`app-shell.tsx`
 * du socle, l. 270-330, sans AppShell) :
 *  · l'hôte UNIQUE de la couche d'appel (pool de salles, connecteur, entrants,
 *    surface, tonalités, Échap) ;
 *  · le battement de présence dans le réseau courant ;
 *  · le stockage local du dock iCom et du magasin d'appel (sortie audio),
 *    préfixé par le réseau (un état par réseau) ; quand l'application héberge
 *    Messages dans sa coque (présentation `"workspace"`), la carte part
 *    rétractée tant que rien n'est mémorisé.
 *
 * Le dock iCom lui-même n'est PAS monté ici : comme au socle, il se pose dans le
 * rail de la page qui l'accueille (et se détache en carte flottante vers `body`).
 * L'hôte du direct (`DirectSessionHost`) rejoint cette couche avec le lot `live`.
 */
import { useNetwork } from "@antsia/api/network"

import { configureDockStorage } from "../features/messagerie/dock-store"
import { useMessagesLayout } from "../features/messagerie/use-messages-layout"
import { configureCallStoreStorage } from "../stores"
import { GlobalCallSurfaceHost } from "./communication/global-call-surface-host"
import { DirectSessionHost } from "./communication/direct-session-host"
import { usePresenceHeartbeat } from "./presence/use-presence-heartbeat"

export function CommunicationShell() {
  const { storagePrefix, liveAvailable } = useNetwork()
  const { hosted } = useMessagesLayout()
  // Idempotent et synchrone : le dock lit son état au premier rendu.
  configureDockStorage(storagePrefix, { collapsedByDefault: hosted })
  configureCallStoreStorage(storagePrefix)
  usePresenceHeartbeat()
  return <><GlobalCallSurfaceHost />{liveAvailable ? <DirectSessionHost /> : null}</>
}
