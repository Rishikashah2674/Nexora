import { combineReducers } from "redux";

import authReducer from "./authReducer.js";
import postReducer from "./postReducer.js";
import commentReducer from "./CommentReducer.js";
import notificationReducer from "./NotificationReducer.js";
import messageReducer from "./MessageReducer.js";
import storyReducer from "./StoryReducer.js";

export const reducers = combineReducers({
    authReducer,
    postReducer,
    commentReducer,
    notificationReducer,
    messageReducer,
    storyReducer
});
