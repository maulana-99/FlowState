use super::*;

#[test]
fn byte_budget_is_inclusive_overflow_safe_and_rejection_is_nonmutating() {
    for limit in [0, 7, MAX_TRANSFER, MAX_SNAPSHOT, usize::MAX] {
        let mut bytes = 0;
        charge_bytes(&mut bytes, limit, limit).unwrap();
        assert_eq!(bytes, limit);
        assert!(charge_bytes(&mut bytes, 1, limit).is_err());
        assert_eq!(bytes, limit);
    }
    let mut bytes = usize::MAX - 1;
    assert!(charge_bytes(&mut bytes, 2, usize::MAX).is_err());
    assert_eq!(bytes, usize::MAX - 1);
    let mut bytes = 3;
    charge_bytes(&mut bytes, 4, 7).unwrap();
    assert!(charge_bytes(&mut bytes, 1, 7).is_err());
}
#[test]
fn production_policy_units_and_maximum_blob_encoding_are_unchanged() {
    assert_eq!(MAX_TRANSFER, 15 * 1024 * 1024);
    assert_eq!(MAX_SNAPSHOT, 100 * 1024 * 1024);
    assert_eq!(MAX_SYNC_OBJECTS, 1000);
    assert_eq!(MAX_BLOB, 10 * 1024 * 1024);
    let record = Object::Blob(vec![9; MAX_BLOB]).record().unwrap();
    assert_eq!(record.data.len(), 13_981_030); // FGB1 + u64 length + content, unpadded.
    assert!(record.data.len() < MAX_TRANSFER);
    let Object::Blob(bytes) = record.decode().unwrap() else {
        panic!("blob")
    };
    assert_eq!(bytes.len(), MAX_BLOB);
    assert!(Object::Blob(vec![0; MAX_BLOB + 1]).record().is_err());
}
