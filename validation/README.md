# validation

v1.2 검증 산출물입니다.

- `reference_metrics.json`: 전체기간 회귀 기준값
- `crosscheck_result.txt`: S3ACore와 S3ALedger를 동일 이론체결로 실행한 0bp / 5bp 교차검증 결과

개발 검증에서는 제공된 SOXL/SOXX CSV를 임시 JSON으로 변환해 `crosscheck.js`를 실행했습니다. 사용자 패키지에는 원본 시장데이터를 포함하지 않습니다.
