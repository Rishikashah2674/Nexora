import * as UserApi from '../api/UserRequest';

export const updateUser = (id, formData) => async (dispatch) => {
    dispatch({ type: "UPDATING_START" });

    try {
        const { data } = await UserApi.updateUser(id, formData);
        dispatch({ type: "UPDATING_SUCCESS", data: data });
        return data;
    } catch (error) {
        dispatch({ type: "UPDATING_FAIL" });
        throw error;
    }
};

export const followUser = (id, data) => async (dispatch) => {
    const res = await UserApi.followUser(id, data);
    if (res?.data?.status !== 'requested') {
        dispatch({ type: "FOLLOW_USER", data: id });
    }
    return res?.data;
};

export const unFollowUser = (id, data) => async (dispatch) => {
    const res = await UserApi.unFollowUser(id, data);
    if (res?.data?.status !== 'cancelled') {
        dispatch({ type: "UNFOLLOW_USER", data: id });
    }
    return res?.data;
};
