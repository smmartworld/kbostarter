# 예전 Streamlit 주소로 들어온 사람을 새 주소로 안내한다. 예전 앱은 backup/streamlit-v4.2 브랜치에 있다.
import streamlit as st

URL = "https://smmartworld.github.io/kbostarter/"
st.set_page_config(page_title="선발누구")
st.title("선발누구가 이사했어요")
st.write("새 주소에서 더 빠르고 정확해진 예측을 볼 수 있어요.")
st.link_button("새 선발누구 열기", URL, type="primary")
