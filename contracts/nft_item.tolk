tolk 1.5

const ERR_UNAUTHORIZED = 401;
const ERR_NOT_INITIALIZED = 405;
const ERR_UNKNOWN_OP = 0xffff;

struct NftItemStorage {
    index: uint64
    collectionAddress: address
    ownerAddress: address
    content: cell
}

@overflow1023_policy("suppress")
struct (0x5fcc3d14) NftTransfer {
    queryId: uint64
    newOwner: address
    responseDestination: any_address
    customPayload: cell?
    forwardAmount: coins
    forwardPayload: RemainingBitsAndRefs
}

@overflow1023_policy("suppress")
struct (0x05138d91) OwnershipAssigned {
    queryId: uint64
    prevOwner: address
    forwardPayload: RemainingBitsAndRefs
}

struct (0x2fcb26a2) GetStaticData {
    queryId: uint64
}

struct (0x8b771735) ReportStaticData {
    queryId: uint64
    index: uint256
    collectionAddress: address
}

struct (0xd53276db) Excesses {
    queryId: uint64
}

type NftItemMessage =
    | NftTransfer
    | GetStaticData;

fun isInitialized(ds: slice): bool {
    return ds.remainingRefsCount() > 0;
}

fun onInternalMessage(in: InMessage) {
    var ds = contract.getData().beginParse();
    if (!isInitialized(ds)) {
        val index = ds.loadUint(64);
        val collectionAddress = ds.loadAddress();
        assert (in.senderAddress == collectionAddress) throw ERR_UNAUTHORIZED;

        val ownerAddress = in.body.loadAddress();
        val content = in.body.loadRef();
        val initSt: NftItemStorage = {
            index,
            collectionAddress,
            ownerAddress,
            content,
        };
        contract.setData(initSt.toCell());
        return;
    }

    if (in.body.isEmpty()) {
        return;
    }
    var st = NftItemStorage.fromCell(contract.getData());
    val msg = lazy NftItemMessage.fromSlice(in.body);
    match (msg) {
        NftTransfer => {
            assert (in.senderAddress == st.ownerAddress) throw ERR_UNAUTHORIZED;

            val prevOwner = st.ownerAddress;
            st.ownerAddress = msg.newOwner;
            contract.setData(st.toCell());

            if (msg.forwardAmount > 0) {
                val assignMsg = createMessage({
                    bounce: BounceMode.NoBounce,
                    value: msg.forwardAmount,
                    dest: msg.newOwner,
                    body: OwnershipAssigned {
                        queryId: msg.queryId,
                        prevOwner,
                        forwardPayload: msg.forwardPayload,
                    },
                });
                assignMsg.send(SEND_MODE_PAY_FEES_SEPARATELY);
            }

            if (!msg.responseDestination.isNone()) {
                val excessMsg = createMessage({
                    bounce: BounceMode.NoBounce,
                    value: 0,
                    dest: msg.responseDestination as address,
                    body: Excesses { queryId: msg.queryId },
                });
                excessMsg.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE | SEND_MODE_IGNORE_ERRORS);
            }
        }
        GetStaticData => {
            val reply = createMessage({
                bounce: BounceMode.NoBounce,
                value: 0,
                dest: in.senderAddress,
                body: ReportStaticData {
                    queryId: msg.queryId,
                    index: st.index as uint256,
                    collectionAddress: st.collectionAddress,
                },
            });
            reply.send(SEND_MODE_CARRY_ALL_REMAINING_MESSAGE_VALUE);
        }
        else => {
            throw ERR_UNKNOWN_OP;
        }
    }
}

get fun get_nft_data(): (bool, uint64, address, any_address, cell) {
    var ds = contract.getData().beginParse();
    if (!isInitialized(ds)) {
        val index = ds.loadUint(64);
        val collectionAddress = ds.loadAddress();
        return (false, index, collectionAddress, createAddressNone(), createEmptyCell());
    }
    val st = NftItemStorage.fromCell(contract.getData());
    return (true, st.index, st.collectionAddress, st.ownerAddress as any_address, st.content);
}
