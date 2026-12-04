const DEFAULT_MSG_BUCKET = {
    items: [],
    loading: false,
    loadingOlder: false,
    error: null,
    olderError: null,
    hasMore: false,
    nextCursor: null,
    fetchedOnce: false
};

const initialState = {
    conversations: [],
    conversationsLoading: false,
    conversationsError: null,
    selectedConversationId: null,
    openingConversation: false,
    openError: null,
    messagesByConversationId: {},
    sending: false,
    sendError: null,
    uploadingImage: false,
    uploadProgress: 0,
    deletingMessageIds: {},
    deleteError: null,
    socketStatus: 'idle',
    onlineUserIds: {},
    typingByConversationId: {}
};

const getBucket = (state, convId) => state.messagesByConversationId?.[convId] || DEFAULT_MSG_BUCKET;

const sortConversationsByActivity = (list = []) =>
    list.slice().sort(
        (a, b) =>
            new Date(b?.lastMessageAt || b?.updatedAt || b?.createdAt || 0).getTime() -
            new Date(a?.lastMessageAt || a?.updatedAt || a?.createdAt || 0).getTime()
    );

const upsertConversation = (list = [], incoming, unreadOverride = undefined) => {
    if (!incoming?._id) return list;
    const existing = list.find((c) => c._id === incoming._id);
    const merged = {
        ...existing,
        ...incoming,
        unreadCount:
            typeof unreadOverride === 'number'
                ? unreadOverride
                : typeof incoming.unreadCount === 'number'
                ? incoming.unreadCount
                : existing?.unreadCount || 0
    };
    const filtered = list.filter((c) => c._id !== incoming._id);
    return sortConversationsByActivity([merged, ...filtered]);
};

const mergeMessageRecords = (prev, incoming) => {
    if (!prev) return incoming;
    const isDeleted = Boolean(prev.isDeleted || incoming.isDeleted);
    const readAt = prev.readAt || incoming.readAt || null;
    const deliveredAt = prev.deliveredAt || incoming.deliveredAt || readAt || null;
    return {
        ...prev,
        ...incoming,
        isDeleted,
        deletedAt: isDeleted ? (prev.deletedAt || incoming.deletedAt || null) : null,
        content: isDeleted ? '' : (incoming.content ?? prev.content ?? ''),
        media: isDeleted ? null : (incoming.media ?? prev.media ?? null),
        deliveredAt,
        readAt
    };
};

const mergeMessagesUnique = (olderList = [], newerList = []) => {
    const byId = new Map();
    for (const m of [...olderList, ...newerList]) {
        if (!m || !m._id) continue;
        const idStr = String(m._id);
        const prev = byId.get(idStr);
        byId.set(idStr, mergeMessageRecords(prev, m));
    }
    return Array.from(byId.values()).sort((a, b) => {
        const diff = new Date(a?.createdAt || 0).getTime() - new Date(b?.createdAt || 0).getTime();
        if (diff !== 0) return diff;
        return String(a?._id || '').localeCompare(String(b?._id || ''));
    });
};

const messageReducer = (state = initialState, action) => {
    switch (action.type) {
        case 'CONVERSATIONS_FETCH_START':
            return {
                ...state,
                conversationsLoading: true,
                conversationsError: null
            };

        case 'CONVERSATIONS_FETCH_SUCCESS':
            return {
                ...state,
                conversations: sortConversationsByActivity(action.data?.conversations || []),
                conversationsLoading: false,
                conversationsError: null,
                openError: null
            };

        case 'CONVERSATIONS_FETCH_FAIL':
            return {
                ...state,
                conversationsLoading: false,
                conversationsError: action.error || 'Unable to load conversations.'
            };

        case 'CONVERSATION_OPEN_START':
            return {
                ...state,
                openingConversation: true,
                openError: null
            };

        case 'CONVERSATION_OPEN_SUCCESS': {
            const conv = action.data?.conversation;
            return {
                ...state,
                openingConversation: false,
                openError: null,
                selectedConversationId: conv?._id || state.selectedConversationId,
                conversations: conv ? upsertConversation(state.conversations, conv) : state.conversations
            };
        }

        case 'CONVERSATION_OPEN_FAIL':
            return {
                ...state,
                openingConversation: false,
                openError: action.error || 'Could not open conversation.'
            };

        case 'CONVERSATION_SELECT':
            return {
                ...state,
                selectedConversationId: action.conversationId || null,
                sendError: null,
                openError: null
            };

        case 'MESSAGES_FETCH_START': {
            const convId = action.conversationId;
            if (!convId) return state;
            const bucket = getBucket(state, convId);
            return {
                ...state,
                messagesByConversationId: {
                    ...state.messagesByConversationId,
                    [convId]: {
                        ...bucket,
                        loading: action.appendOlder ? bucket.loading : true,
                        loadingOlder: action.appendOlder ? true : bucket.loadingOlder,
                        error: action.appendOlder ? bucket.error : null,
                        olderError: action.appendOlder ? null : bucket.olderError
                    }
                }
            };
        }

        case 'MESSAGES_FETCH_SUCCESS': {
            const convId = action.conversationId;
            if (!convId) return state;
            const bucket = getBucket(state, convId);
            const { messages = [], pagination = {} } = action.data || {};
            const nextItems = action.appendOlder
                ? mergeMessagesUnique(messages, bucket.items)
                : mergeMessagesUnique([], messages);

            return {
                ...state,
                messagesByConversationId: {
                    ...state.messagesByConversationId,
                    [convId]: {
                        ...bucket,
                        items: nextItems,
                        hasMore: Boolean(pagination.hasMore),
                        nextCursor: pagination.nextCursor || null,
                        loading: false,
                        loadingOlder: false,
                        error: null,
                        olderError: null,
                        fetchedOnce: true
                    }
                }
            };
        }

        case 'MESSAGES_FETCH_FAIL': {
            const convId = action.conversationId;
            if (!convId) return state;
            const bucket = getBucket(state, convId);
            return {
                ...state,
                messagesByConversationId: {
                    ...state.messagesByConversationId,
                    [convId]: {
                        ...bucket,
                        loading: false,
                        loadingOlder: false,
                        error: action.appendOlder ? bucket.error : action.error,
                        olderError: action.appendOlder ? action.error : bucket.olderError
                    }
                }
            };
        }

        case 'MESSAGE_SEND_START':
            return {
                ...state,
                sending: true,
                sendError: null,
                uploadingImage: Boolean(action.isImage),
                uploadProgress: action.isImage ? 0 : state.uploadProgress
            };

        case 'MESSAGE_UPLOAD_PROGRESS':
            return {
                ...state,
                uploadProgress: Number.isFinite(action.progress) ? action.progress : state.uploadProgress
            };

        case 'MESSAGE_SEND_SUCCESS': {
            const convId = action.conversationId;
            const sentMsg = action.data?.message;
            const updatedConv = action.data?.conversation;
            const bucket = convId ? getBucket(state, convId) : DEFAULT_MSG_BUCKET;

            return {
                ...state,
                sending: false,
                sendError: null,
                uploadingImage: false,
                uploadProgress: 0,
                conversations: updatedConv
                    ? upsertConversation(state.conversations, updatedConv)
                    : state.conversations,
                messagesByConversationId:
                    convId && sentMsg
                        ? {
                              ...state.messagesByConversationId,
                              [convId]: {
                                  ...bucket,
                                  items: mergeMessagesUnique(bucket.items, [sentMsg]),
                                  fetchedOnce: true
                              }
                          }
                        : state.messagesByConversationId
            };
        }

        case 'MESSAGE_SEND_FAIL':
            return {
                ...state,
                sending: false,
                uploadingImage: false,
                uploadProgress: 0,
                sendError: action.error || 'Failed to send message.'
            };

        case 'MESSAGE_DELETE_START': {
            const msgId = action.messageId ? String(action.messageId) : null;
            if (!msgId) return state;
            return {
                ...state,
                deleteError: null,
                deletingMessageIds: {
                    ...state.deletingMessageIds,
                    [msgId]: true
                }
            };
        }

        case 'MESSAGE_DELETE_SUCCESS':
        case 'SOCKET_MESSAGE_DELETED': {
            const deletedMsg = action.data?.message || action.message;
            const updatedConv = action.data?.conversation || action.conversation;
            const convId =
                action.conversationId ||
                deletedMsg?.conversationId ||
                updatedConv?._id;
            if (!convId || !deletedMsg?._id) return state;

            const convIdStr = String(convId);
            const msgIdStr = String(deletedMsg._id);
            const bucket = getBucket(state, convIdStr);
            const nextDeleting = { ...(state.deletingMessageIds || {}) };
            delete nextDeleting[msgIdStr];

            const targetMsg = bucket.items.find((item) => item && String(item._id) === msgIdStr);
            const wasUnreadFromOther =
                targetMsg &&
                !targetMsg.isDeleted &&
                !targetMsg.readAt &&
                action.currentUserId &&
                String(targetMsg.senderId) !== String(action.currentUserId);

            const nextItems = bucket.items.map((item) =>
                item && String(item._id) === msgIdStr
                    ? mergeMessageRecords(item, {
                          ...deletedMsg,
                          isDeleted: true,
                          deletedAt: deletedMsg.deletedAt || item.deletedAt || null,
                          content: '',
                          media: null
                      })
                    : item
            );

            let nextConversations = updatedConv
                ? upsertConversation(state.conversations, updatedConv)
                : state.conversations;

            if (wasUnreadFromOther && !updatedConv) {
                nextConversations = nextConversations.map((c) =>
                    c._id === convIdStr
                        ? { ...c, unreadCount: Math.max(0, (c.unreadCount || 0) - 1) }
                        : c
                );
            }

            return {
                ...state,
                deleteError: null,
                deletingMessageIds: nextDeleting,
                conversations: nextConversations,
                messagesByConversationId: {
                    ...state.messagesByConversationId,
                    [convIdStr]: {
                        ...bucket,
                        items: nextItems
                    }
                }
            };
        }

        case 'MESSAGE_DELETE_FAIL': {
            const msgId = action.messageId ? String(action.messageId) : null;
            const nextDeleting = { ...(state.deletingMessageIds || {}) };
            if (msgId) delete nextDeleting[msgId];
            return {
                ...state,
                deletingMessageIds: nextDeleting,
                deleteError: action.error || 'Failed to delete message.'
            };
        }

        case 'SOCKET_STATUS_CHANGE':
            return {
                ...state,
                socketStatus: action.status || 'idle'
            };

        case 'PRESENCE_LIST_SET': {
            const nextOnline = {};
            for (const uid of (action.onlineUserIds || [])) {
                if (uid) nextOnline[String(uid)] = true;
            }
            return {
                ...state,
                onlineUserIds: nextOnline
            };
        }

        case 'PRESENCE_USER_UPDATE': {
            const uid = action.userId ? String(action.userId) : null;
            if (!uid) return state;
            const nextOnline = { ...(state.onlineUserIds || {}) };
            if (action.isOnline) {
                nextOnline[uid] = true;
            } else {
                delete nextOnline[uid];
            }
            return {
                ...state,
                onlineUserIds: nextOnline
            };
        }

        case 'TYPING_CLEAR_ALL':
            return {
                ...state,
                typingByConversationId: {}
            };

        case 'TYPING_STATUS_UPDATE': {
            const convId = action.conversationId ? String(action.conversationId) : null;
            const uid = action.userId ? String(action.userId) : null;
            if (!convId || !uid) return state;

            const currentConvTyping = { ...(state.typingByConversationId?.[convId] || {}) };
            if (action.isTyping) {
                currentConvTyping[uid] = true;
            } else {
                delete currentConvTyping[uid];
            }

            return {
                ...state,
                typingByConversationId: {
                    ...state.typingByConversationId,
                    [convId]: currentConvTyping
                }
            };
        }

        case 'SOCKET_MESSAGE_RECEIVED': {
            const convId = action.conversationId ? String(action.conversationId) : null;
            const incomingMsg = action.message;
            const incomingConv = action.conversation;
            if (!convId || !incomingMsg?._id) return state;

            const bucket = getBucket(state, convId);
            const alreadyPresent = bucket.items.some((m) => m._id === incomingMsg._id);
            const nextItems = mergeMessagesUnique(bucket.items, [incomingMsg]);

            const isFromOther =
                !action.currentUserId ||
                String(incomingMsg.senderId) !== String(action.currentUserId);
            const isActiveThread =
                action.activeConversationId &&
                String(action.activeConversationId) === convId;

            const existingConv = state.conversations.find((c) => c._id === convId);
            let nextUnreadCount = existingConv?.unreadCount || 0;
            if (!alreadyPresent && isFromOther && !isActiveThread) {
                nextUnreadCount += 1;
            } else if (isActiveThread) {
                nextUnreadCount = 0;
            }

            const updatedConv = incomingConv
                ? incomingConv
                : existingConv
                ? {
                      ...existingConv,
                      lastMessage: {
                          text: incomingMsg.content,
                          senderId: incomingMsg.senderId,
                          createdAt: incomingMsg.createdAt,
                          messageType: incomingMsg.messageType || 'text'
                      },
                      lastMessageAt: incomingMsg.createdAt || existingConv.lastMessageAt
                  }
                : null;

            // Clear sender typing indicator once their message arrives
            const convTyping = { ...(state.typingByConversationId?.[convId] || {}) };
            if (incomingMsg.senderId) {
                delete convTyping[String(incomingMsg.senderId)];
            }

            return {
                ...state,
                conversations: updatedConv
                    ? upsertConversation(state.conversations, updatedConv, nextUnreadCount)
                    : state.conversations,
                messagesByConversationId: {
                    ...state.messagesByConversationId,
                    [convId]: {
                        ...bucket,
                        items: nextItems,
                        fetchedOnce: true
                    }
                },
                typingByConversationId: {
                    ...state.typingByConversationId,
                    [convId]: convTyping
                }
            };
        }

        case 'MESSAGE_RECEIPT_UPDATE': {
            const {
                conversationId,
                type,
                messageIds = [],
                deliveredAt,
                readAt,
                actorId,
                currentUserId
            } = action.data || {};
            if (!conversationId) return state;

            const convId = String(conversationId);
            const targetSet = new Set((messageIds || []).map(String));
            const bucket = getBucket(state, convId);

            const nextItems = bucket.items.map((msg) => {
                if (!msg?._id || !targetSet.has(String(msg._id))) return msg;
                const nextDelivered = msg.deliveredAt || deliveredAt || (type === 'read' ? readAt : null) || null;
                const nextRead = type === 'read' ? msg.readAt || readAt || null : msg.readAt || null;
                return {
                    ...msg,
                    deliveredAt: nextDelivered,
                    readAt: nextRead
                };
            });

            const shouldClearUnread =
                type === 'read' &&
                (!actorId || !currentUserId || String(actorId) === String(currentUserId));

            const nextConversations = shouldClearUnread
                ? state.conversations.map((c) => (c._id === convId ? { ...c, unreadCount: 0 } : c))
                : state.conversations;

            return {
                ...state,
                conversations: nextConversations,
                messagesByConversationId: {
                    ...state.messagesByConversationId,
                    [convId]: {
                        ...bucket,
                        items: nextItems
                    }
                }
            };
        }

        case 'CONVERSATION_MARK_READ_LOCAL': {
            const convId = action.conversationId ? String(action.conversationId) : null;
            if (!convId) return state;
            return {
                ...state,
                conversations: state.conversations.map((c) =>
                    c._id === convId ? { ...c, unreadCount: 0 } : c
                )
            };
        }

        case 'AUTH_SUCCESS':
        case 'LOG_OUT':
            return { ...initialState };

        default:
            return state;
    }
};

export default messageReducer;
