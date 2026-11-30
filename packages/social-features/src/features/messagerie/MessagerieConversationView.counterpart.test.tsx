// @vitest-environment jsdom
/**
 * IM-09 — ce que la vue d'une conversation donne à son en-tête sur le
 * correspondant : ses badges CALCULÉS par le serveur (le fil, sinon le profil
 * publié du destinataire d'un brouillon) et l'emplacement que l'application
 * déclare (`ConversationCounterpartRenderer`), désigné par l'identifiant public.
 * Ni dans un groupe, ni sans profil publié ; rien sans déclaration (antsia.ga).
 *
 * Même harnais que `MessagerieConversationView.protection.test.tsx` : la vue
 * montée avec une source injectée, l'en-tête remplacé par une sonde.
 */
import type { Id } from "@antsia/api/engine"
import type { EngineConversationCounterpartRenderer } from "@antsia/api/network"
import type { Badge } from "@antsia/social-domain/badges"
import { cleanup, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { renderWithEngine, TEST_NETWORK_ID } from "../../tests/engine-wrapper"

const mocks = vi.hoisted(() => ({
	group: false,
	empty: [] as unknown[],
	headers: [] as Array<{ badges?: readonly string[] | null; slot: boolean }>,
	recipient: null as null | { displayName: string; handle: string; badges: string[]; avatar: { url: null } },
	groupData: { title: "Équipe", myRole: "member", memberCount: 2, activeCall: null, pinnedMessage: null },
}))

vi.mock("@antsia/api/hooks", () => ({
	useConvexMutationQuery: () => ({ isPending: false, mutateAsync: async () => null }),
	useAuthenticatedConvexQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
		const name = getFunctionName(reference)
		const data = name.endsWith(":getGroupThread") && mocks.group
			? mocks.groupData
			: name.endsWith(":getPublicProfile") && args !== "skip"
				? mocks.recipient
				: name.endsWith(":listTyping") || name.endsWith(":listGroupTyping") ? mocks.empty : undefined
		return { data, isLoading: false, isError: false, isFetching: false, error: null, refetch: vi.fn() }
	},
}))
vi.mock("convex/react", async (importOriginal) => ({
	...await importOriginal<typeof import("convex/react")>(),
	useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
	usePaginatedQuery: () => ({ results: mocks.empty, status: "Exhausted", loadMore: vi.fn() }),
}))
vi.mock("@antsia/ui/overlay", () => ({ useVisualViewport: () => undefined }))
vi.mock("../iappel/presence-dot", () => ({
	useConnectionsPresence: () => ({ presenceOf: () => null }),
	PresenceDot: () => null,
}))
vi.mock("../iappel/use-launch-conference", () => ({
	useConferenceLaunchAvailable: () => false,
	useLaunchConference: () => vi.fn(),
}))
vi.mock("./use-draft-existing-thread", () => ({ useOpenExistingThreadForDraft: () => undefined }))
vi.mock("./MessageComposer", () => ({ MessageComposer: () => null }))
// L'en-tête rend l'emplacement qu'il reçoit, et note les badges.
vi.mock("./ConversationHeader", () => ({
	ConversationHeader: (props: { badges?: readonly string[] | null; counterpartSlot?: ReactNode }) => {
		mocks.headers.push({ badges: props.badges, slot: props.counterpartSlot !== undefined })
		return <div data-testid="header">{props.counterpartSlot}</div>
	},
}))
vi.mock("./PersonProtectionMenu", () => ({ PersonProtectionMenu: () => null }))
vi.mock("./messagerie-styles", () => ({ MessagerieStyles: () => null }))
vi.mock("./MessagerieGroupeInfos", () => ({ MessagerieGroupeInfos: () => null }))
vi.mock("./ForwardMessageSheet", () => ({ ForwardMessageSheet: () => null }))
vi.mock("./NewMessagesPill", () => ({ NewMessagesPill: () => null }))

import { MessagerieConversationView } from "./MessagerieConversationView"
import { SOURCE_AGENT, type MessagerieSource } from "./messagerie-source"

const DIRECT_THREAD = "thread-direct" as Id<"personalThreads">
const GROUP_THREAD = "thread-group" as Id<"groupThreads">
const AWA = "persons_awa" as Id<"persons">
/** Le nom de la personne en face : une donnée du test, pas un texte d'interface. */
const NAME = "Awa NDONG"

/** L'emplacement d'une application : dit le réseau et l'identifiant reçus. */
const Slot: EngineConversationCounterpartRenderer = ({ networkId, handle }) => <span data-testid="slot" data-network={networkId}>{handle}</span>

function thread(published: boolean, badges: Badge[]) {
	return {
		threadId: DIRECT_THREAD,
		counterpart: { personId: AWA, displayName: published ? NAME : null, handle: published ? "awa" : null, headline: null, avatarUrl: null, source: published ? "published" : "unknown", badges },
		lastMessageAt: 1,
		unreadCount: 0,
	}
}

function injectedSource(published: boolean, badges: Badge[]): MessagerieSource {
	return {
		...SOURCE_AGENT,
		useThreads: () => ({ data: [thread(published, badges)] as never, isLoading: false, isError: false, error: null, refetch: vi.fn(), isFetching: false, enabled: true }),
		useThreadById: () => ({ data: undefined, isLoading: false, isError: false, enabled: false }),
		useGroupThreads: () => ({ data: [], isLoading: false, isError: false, error: null, refetch: vi.fn(), isFetching: false, enabled: true }),
		useStartCall: () => ({ isPending: false, appeler: async () => { throw new Error("appel hors recette") } }),
	}
}

function mount(options: { kind?: "chat" | "groupe" | "draft"; published?: boolean; badges?: Badge[]; declared?: boolean } = {}) {
	const kind = options.kind ?? "chat"
	mocks.group = kind === "groupe"
	const nav = { back: vi.fn(), openConversation: vi.fn(), openCompose: vi.fn(), openComposeGroupe: vi.fn() }
	renderWithEngine(<MessagerieConversationView
		conversationKey={kind === "draft" ? "draft:awa" : kind === "groupe" ? `groupe:${GROUP_THREAD}` : `chat:${DIRECT_THREAD}`}
		variant="page"
		nav={nav}
		draft=""
		open
		source={injectedSource(options.published ?? true, options.badges ?? ["verified"])}
	/>, options.declared === false ? {} : { ConversationCounterpartRenderer: Slot })
}

beforeEach(() => {
	mocks.headers = []
	mocks.group = false
	mocks.recipient = null
})
afterEach(cleanup)

describe("MessagerieConversationView — le correspondant dans l'en-tête (IM-09)", () => {
	it("un fil à deux : les badges du fil, et l'emplacement de l'application avec le réseau et l'identifiant public", () => {
		mount()
		expect(mocks.headers.at(-1)).toEqual({ badges: ["verified"], slot: true })
		const slot = screen.getByTestId("slot")
		expect(slot.textContent).toBe("awa")
		expect(slot.dataset.network).toBe(String(TEST_NETWORK_ID))
	})

	it("sans déclaration de l'application (antsia.ga) : les badges, aucun emplacement", () => {
		mount({ declared: false })
		expect(mocks.headers.at(-1)).toEqual({ badges: ["verified"], slot: false })
		expect(screen.queryByTestId("slot")).toBeNull()
	})

	it("un correspondant sans profil publié : aucun identifiant public, aucun emplacement ; ses badges vides suivent", () => {
		mount({ published: false, badges: [] })
		expect(mocks.headers.at(-1)).toEqual({ badges: [], slot: false })
	})

	it("un groupe n'a ni badges ni emplacement", () => {
		mount({ kind: "groupe" })
		expect(mocks.headers.at(-1)).toEqual({ badges: null, slot: false })
	})

	it("un brouillon : les badges du profil publié du destinataire, l'emplacement par l'identifiant du brouillon", () => {
		mocks.recipient = { displayName: NAME, handle: "awa", badges: ["official"], avatar: { url: null } }
		mount({ kind: "draft" })
		expect(mocks.headers.at(-1)).toEqual({ badges: ["official"], slot: true })
		expect(screen.getByTestId("slot").textContent).toBe("awa")
	})
})
